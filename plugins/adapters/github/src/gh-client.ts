/**
 * GitHub CLI (`gh`) 客户端封装
 *
 * 支持三种认证方式：
 * 1. gh CLI 默认凭据（gh auth login）
 * 2. GitHub App — JWT → Installation Token（自动续期）
 * 3. 个人 OAuth Token（用户绑定 / Device Flow）
 *
 * 零外部依赖，使用 Node.js 原生模块。
 */

import { spawn } from 'node:child_process';
import { createEndpointOperation } from 'zhin.js/adapter';
import { EndpointDeliveryError } from '@zhin.js/im';
import { redactSecretText } from '@zhin.js/logger';
import crypto from 'node:crypto';
import fs from 'node:fs';

// ── GitHub App 认证配置 ──────────────────────────────────────────────

export interface AppAuth {
  appId: string | number;
  /** PEM 格式私钥内容，或私钥文件路径 */
  privateKey: string;
}

export interface GitHubBotIdentity {
  login: string;
  email: string;
  slug: string;
  userId: number;
}

export interface GitHubCommitAuthor {
  name: string;
  email: string;
  date?: string;
}

export interface GitHubInstallationRepoSummary {
  fullName: string;
  private: boolean;
  defaultBranch?: string;
}

export type GitHubInstallationTokenStatus = 'valid' | 'expiring' | 'expired' | 'none';

export interface GitHubInstallationSummary {
  id: number;
  accountLogin: string;
  accountType: string;
  targetType: string;
  tokenStatus: GitHubInstallationTokenStatus;
  tokenExpiresAt?: number;
  repos: GitHubInstallationRepoSummary[];
  repoCount: number;
  syncError?: string;
}

export interface GitHubRateLimitSnapshot {
  limit: number;
  remaining: number;
  resetAt: number;
  resource?: string;
  updatedAt: number;
}

export interface GhClientOptions {
  readonly signal?: AbortSignal;
  /** GitHub Enterprise 主机名（默认 github.com） */
  host?: string;
  /** 覆盖 gh CLI 默认认证的 Personal Access Token / OAuth Token */
  token?: string;
  /** GitHub App 认证 — 自动管理 Installation Token */
  appAuth?: AppAuth;
}

/** Per-request cancellation is independent of this account's execution lifetime. */
export interface GhRequestLifetime { readonly signal?: AbortSignal }
/** An API action and its transport inputs, retained together through authentication and subprocess IO. */
export interface GhApiRequest extends GhRequestLifetime {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}
/** One comment publication, shared by issue and PR conversation sends. */
export interface GhCommentRequest extends GhRequestLifetime {
  readonly repo: string;
  readonly number: number;
  readonly body: string;
}
interface GhCommandRequest extends GhRequestLifetime { readonly args: readonly string[]; readonly stdin?: string; readonly token?: string }

export class GhClient {
  protected apiHost?: string;
  protected executionSignal?: AbortSignal;
  protected bindExecutionSignal(signal: AbortSignal): void { this.executionSignal = signal; }
  /** Aborted when the owning endpoint stops; long-running background work should observe it. */
  get lifecycleSignal(): AbortSignal | undefined { return this.executionSignal; }
  private token?: string;
  private _appAuth?: AppAuth;
  private _resolvedKey?: string;
  private _user: string | null = null;
  /** Installation Token 缓存: installationId → { token, expiresAt } */
  private _installationTokens = new Map<number, { token: string; expiresAt: number }>();
  /** repo(小写) → installationId */
  private _repoToInstallation = new Map<string, number>();
  /** installationId → 授权仓库详情 */
  private _installationRepos = new Map<number, GitHubInstallationRepoSummary[]>();
  /** installationId → 最近一次同步失败的脱敏错误原因 */
  private _installationSyncErrors = new Map<number, string>();
  /** 所有 Installation 信息 */
  private _allInstallations: Array<{ id: number; account: { login: string; type: string }; target_type: string }> = [];
  /** 上次 syncInstallations 时间 (ms) */
  private _lastSyncTime = 0;
  /** 上次 syncInstallations 脱敏错误信息 */
  private _lastSyncError: string | null = null;
  /** 最近观测到的 GitHub API Rate Limit */
  private _rateLimit: GitHubRateLimitSnapshot | null = null;

  constructor(options: GhClientOptions = {}) {
    this.apiHost = options.host;
    this.executionSignal = options.signal;
    this.token = options.token;
    this._appAuth = options.appAuth;
  }

  protected captureRateLimit(headers?: Headers | null): void {
    if (!headers || typeof headers.get !== 'function') return;
    const limitRaw = headers.get('x-ratelimit-limit');
    const remainingRaw = headers.get('x-ratelimit-remaining');
    const resetRaw = headers.get('x-ratelimit-reset');
    if (limitRaw == null || remainingRaw == null || resetRaw == null) return;
    const limit = Number(limitRaw);
    const remaining = Number(remainingRaw);
    const resetSec = Number(resetRaw);
    if (!Number.isFinite(limit) || !Number.isFinite(remaining) || !Number.isFinite(resetSec)) return;
    this._rateLimit = {
      limit,
      remaining,
      resetAt: resetSec * 1000,
      resource: headers.get('x-ratelimit-resource') || undefined,
      updatedAt: Date.now(),
    };
  }

  protected async fetchNative(input: string, init?: RequestInit): Promise<Response> {
    this.executionSignal?.throwIfAborted(); init?.signal?.throwIfAborted();
    const res = await fetch(input, { ...init, ...(this.executionSignal ? { signal: init?.signal ? AbortSignal.any([this.executionSignal, init.signal]) : this.executionSignal } : {}) });
    this.captureRateLimit((res as { headers?: Headers | null } | undefined)?.headers);
    return res;
  }

  /** 创建使用指定 token 的副本（共享 host 配置，不继承 App 认证） */
  withToken(token: string): GhClient {
    return new GhClient({ host: this.apiHost, token, signal: this.executionSignal });
  }

  get authenticatedUser() { return this._user; }

  // ── 底层执行 ──────────────────────────────────────────────────────

  private exec({ args, stdin, token, signal = this.executionSignal }: GhCommandRequest): Promise<string> {
    signal?.throwIfAborted();
    const fullArgs = this.apiHost ? [...args, '--hostname', this.apiHost] : args;
    const env = token
      ? { ...process.env, GH_TOKEN: token }
      : undefined;
    return new Promise((resolve, reject) => {
      const proc = spawn('gh', fullArgs, { stdio: ['pipe', 'pipe', 'pipe'], env, signal });
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      proc.stdout.on('data', (d: Buffer) => { stdoutChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
      proc.stderr.on('data', (d: Buffer) => { stderrChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
      proc.stdin.on('error', () => {});
      proc.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') reject(new Error('gh CLI 未安装，请先安装: https://cli.github.com/'));
        else reject(err);
      });
      proc.on('close', (code) => {
        const stdout = Buffer.concat(stdoutChunks).toString('utf8');
        const stderr = Buffer.concat(stderrChunks).toString('utf8');
        if (code === 0) resolve(stdout);
        else
          reject(
            Object.assign(new Error(stderr.trim() || `gh exited with code ${code}`), {
              stdout,
              stderr,
              exitCode: code,
            }),
          );
      });
      if (stdin !== undefined) proc.stdin.write(stdin);
      proc.stdin.end();
    });
  }

  // ── API 调用 ──────────────────────────────────────────────────────

  /**
   * 确保 App 认证的 Installation Token 有效（自动按 repo 查找对应安装）
   * @param repo 仓库全名（owner/repo），用于选择正确的 Installation
   */
  private async ensureTokenForRepo(repo?: string, signal?: AbortSignal): Promise<string | undefined> {
    if (!this._appAuth) return this.token;
    let installId: number | undefined;
    if (repo) {
      const key = repo.toLowerCase();
      installId = this._repoToInstallation.get(key);
      if (!installId) {
        // Owner 级别匹配（安装在整个账号/组织上）
        const owner = key.split('/')[0];
        for (const inst of this._allInstallations) {
          if (inst.account.login.toLowerCase() === owner) {
            installId = inst.id;
            break;
          }
        }
      }
      // 懒加载重新发现（5 分钟冷却）
      if (!installId && Date.now() - this._lastSyncTime > 5 * 60_000) {
        await this.syncInstallations({ signal });
        installId = this._repoToInstallation.get(key);
        if (!installId) {
          const owner = key.split('/')[0];
          for (const inst of this._allInstallations) {
            if (inst.account.login.toLowerCase() === owner) {
              installId = inst.id;
              break;
            }
          }
        }
      }
    }
    // 回退到第一个安装
    if (!installId && this._allInstallations.length) {
      installId = this._allInstallations[0].id;
    }
    if (!installId) return this.token;
    const cached = this._installationTokens.get(installId);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }
    await this.refreshInstallationToken(installId, { signal });
    return this._installationTokens.get(installId)?.token;
  }

  async request<T = any>({ method, path, body, headers, signal }: GhApiRequest): Promise<{ ok: boolean; status: number; data: T }> {
    const operationSignal = this.executionSignal && signal ? AbortSignal.any([this.executionSignal, signal]) : this.executionSignal ?? signal;
    const operation = createEndpointOperation({ signal: operationSignal });
    // 从路径自动检测 repo 以选择正确的 Installation Token
    const repoMatch = path.match(/^\/repos\/([^/?]+\/[^/?]+)/);
    const token = await operation.prepare(() => this.ensureTokenForRepo(repoMatch?.[1], operationSignal));
    const args = ['api', path, '--method', method];
    if (body) args.push('--input', '-');
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        args.push('-H', `${k}: ${v}`);
      }
    }
    try {
      const execute = () => this.exec({ args, stdin: body ? JSON.stringify(body) : undefined, token, signal: operationSignal });
      const raw = await operation.run(execute);
      let data: any;
      try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
      return { ok: true, status: 200, data };
    } catch (err: unknown) {
      if (err instanceof EndpointDeliveryError) throw err;
      let data: any;
      const errObj = err instanceof Error ? err : new Error(String(err));
      try { data = (err as any).stdout ? JSON.parse((err as any).stdout) : { message: errObj.message }; } catch {
        data = { message: (err as any).stderr?.trim() || errObj.message };
      }
      return { ok: false, status: (err as any).exitCode || 0, data };
    }
  }

  private get<T = any>(path: string) { return this.request<T>({ method: 'GET', path }); }
  private post<T = any>(path: string, body?: any) { return this.request<T>({ method: 'POST', path, body }); }
  private patch<T = any>(path: string, body?: any) { return this.request<T>({ method: 'PATCH', path, body }); }
  private put<T = any>(path: string, body?: any) { return this.request<T>({ method: 'PUT', path, body }); }
  private del<T = any>(path: string, body?: any) { return this.request<T>({ method: 'DELETE', path, body }); }

  // ── 认证验证 ──────────────────────────────────────────────────────

  async verifyAuth(): Promise<{ ok: boolean; user: string; message: string }> {
    // App 认证模式：自动发现所有安装
    if (this._appAuth) {
      try {
        await this.syncInstallations();
        if (!this._allInstallations.length) {
          return { ok: false, user: '', message: 'GitHub App 没有任何安装，请先在 GitHub 上安装 App' };
        }
        // 用 JWT 查询 App 信息（/app 端点只接受 JWT 认证，不能用 Installation Token）
        const key = this.resolvePrivateKey();
        const jwt = GhClient.createJWT(this._appAuth.appId, key);
        const baseUrl = this.apiHost ? `https://${this.apiHost}/api/v3` : 'https://api.github.com';
        const appRes = await this.fetchNative(`${baseUrl}/app`, {
          headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json' },
        });
        if (appRes.ok) {
          const appData = (await appRes.json()) as { name: string; slug: string; client_id?: string };
          const name = `${appData.slug || appData.name}[bot]`;
          this._user = name;
          this._appSlug = appData.slug || null;
          if (appData.client_id) this._clientId = appData.client_id;
          await this.resolveBotUserId();
          const repos = this._repoToInstallation.size;
          return { ok: true, user: name, message: `GitHub App: ${name} (${this._allInstallations.length} 安装, ${repos} 仓库)` };
        }
        const errBody = await appRes.text().catch(() => '');
        return { ok: false, user: '', message: this.safeReason(`App Token 验证失败 (${appRes.status}): ${githubErrorMessage(errBody)}`) };
      } catch (e: unknown) {
        return { ok: false, user: '', message: this.safeReason((e instanceof Error ? e.message : String(e)) || 'App 认证失败') };
      }
    }
    // Token 模式（用户绑定）或 gh CLI 默认模式
    try {
      if (this.token) {
        // 直接用 token 查 /user
        const r = await this.get<{ login: string }>('/user');
        if (r.ok) {
          this._user = r.data.login;
          return { ok: true, user: r.data.login, message: `token: ${r.data.login}` };
        }
        return { ok: false, user: '', message: 'Token 无效' };
      }
      await this.exec({ args: ['auth', 'status'], token: this.token });
      const raw = await this.exec({ args: ['api', '/user', '--jq', '.login'], token: this.token });
      const login = raw.trim();
      this._user = login;
      return { ok: true, user: login, message: `gh CLI: ${login}` };
    } catch (e: unknown) {
      return { ok: false, user: '', message: this.safeReason((e instanceof Error ? e.message : String(e)) || 'gh 认证检查失败') };
    }
  }

  // ── Issue 评论 (聊天核心) ─────────────────────────────────────────

  // ── REST 便捷方法（gh api 封装，供命令/技能调用） ─────────────────────

  async getRepo(repo: string) {
    return this.get(`/repos/${repo}`);
  }

  async listIssues(repo: string, state: 'open' | 'closed' | 'all' = 'open') {
    return this.get<any[]>(`/repos/${repo}/issues?state=${state}&per_page=30`);
  }

  async getIssue(repo: string, number: number) {
    return this.get(`/repos/${repo}/issues/${number}`);
  }

  async listPRs(repo: string, state: 'open' | 'closed' | 'all' = 'open') {
    return this.get<any[]>(`/repos/${repo}/pulls?state=${state}&per_page=30`);
  }

  async getPR(repo: string, number: number) {
    return this.get(`/repos/${repo}/pulls/${number}`);
  }

  async searchRepos(query: string, perPage = 10) {
    return this.get<{ total_count: number; items: any[] }>(
      `/search/repositories?q=${encodeURIComponent(query)}&per_page=${perPage}`,
    );
  }

  async listCommits(
    repo: string,
    sha?: string,
    _path?: string,
    perPage = 10,
  ) {
    let path = `/repos/${repo}/commits?per_page=${perPage}`;
    if (sha) path += `&sha=${encodeURIComponent(sha)}`;
    return this.get<any[]>(path);
  }

  async listBranches(repo: string, perPage = 20) {
    return this.get<any[]>(`/repos/${repo}/branches?per_page=${perPage}`);
  }

  async listReleases(repo: string, perPage = 10) {
    return this.get<any[]>(`/repos/${repo}/releases?per_page=${perPage}`);
  }

  async listWorkflowRuns(repo: string, perPage = 10) {
    return this.get<{ workflow_runs: any[] }>(
      `/repos/${repo}/actions/runs?per_page=${perPage}`,
    );
  }

  async closeIssue(repo: string, number: number) {
    return this.patch(`/repos/${repo}/issues/${number}`, { state: 'closed' });
  }

  async closePR(repo: string, number: number) {
    return this.patch(`/repos/${repo}/pulls/${number}`, { state: 'closed' });
  }

  async createIssueComment({ repo, number, body, signal }: GhCommentRequest) {
    return this.request<{ id: number; html_url: string; message?: string }>({
      method: 'POST', path: `/repos/${repo}/issues/${number}/comments`, body: { body }, signal,
    });
  }

  async deleteIssueComment(repo: string, commentId: number) {
    return this.del(`/repos/${repo}/issues/comments/${commentId}`);
  }

  async createPRComment(request: GhCommentRequest) {
    return this.createIssueComment(request);
  }

  async deletePRReviewComment(repo: string, commentId: number) {
    return this.del(`/repos/${repo}/pulls/comments/${commentId}`);
  }

  // ── Contents / Pulls（Bot 写操作）──────────────────────────────────

  async getFileContent(repo: string, path: string, ref?: string) {
    let apiPath = `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    if (ref) apiPath += `?ref=${encodeURIComponent(ref)}`;
    return this.get<{ content: string; sha: string; encoding: string }>(apiPath);
  }

  async createOrUpdateFile(
    repo: string,
    path: string,
    content: string,
    message: string,
    options?: { branch?: string; sha?: string },
  ) {
    const body: Record<string, unknown> = {
      message,
      content: Buffer.from(content, 'utf-8').toString('base64'),
    };
    if (options?.branch) body.branch = options.branch;
    if (options?.sha) body.sha = options.sha;
    const apiPath = `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    return this.put<{ commit: { sha: string; html_url?: string }; content: { html_url?: string } }>(
      apiPath,
      body,
    );
  }

  async getRef(repo: string, ref: string) {
    return this.get<{ ref: string; object: { sha: string; type: string } }>(
      `/repos/${repo}/git/ref/${encodeURIComponent(ref)}`,
    );
  }

  async createRef(repo: string, ref: string, sha: string) {
    return this.post(`/repos/${repo}/git/refs`, { ref, sha });
  }

  async createPullRequest(
    repo: string,
    title: string,
    head: string,
    base: string,
    body?: string,
  ) {
    return this.post<{ number: number; html_url: string; head: { ref: string } }>(
      `/repos/${repo}/pulls`,
      { title, head, base, body: body ?? '' },
    );
  }

  getBotLogin(): string | null {
    if (this._user) return this._user;
    if (this._appSlug) return `${this._appSlug}[bot]`;
    return null;
  }

  getCommitAuthor(): GitHubCommitAuthor | null {
    const identity = this.getBotIdentitySync();
    if (!identity) return null;
    return { name: identity.login, email: identity.email, date: new Date().toISOString() };
  }

  getBotIdentitySync(): GitHubBotIdentity | null {
    const slug = this._appSlug;
    const login = this.getBotLogin();
    if (!slug || !login || this._botUserId == null) return null;
    return {
      login,
      slug,
      userId: this._botUserId,
      email: `${this._botUserId}+${login}@users.noreply.github.com`,
    };
  }

  async getBotIdentity(): Promise<GitHubBotIdentity | null> {
    if (!this._appAuth) return null;
    if (this._botUserId == null) await this.resolveBotUserId();
    return this.getBotIdentitySync();
  }

  buildCloneUrl(repo: string, token: string): string {
    const host = this.apiHost || 'github.com';
    return `https://x-access-token:${encodeURIComponent(token)}@${host}/${repo}.git`;
  }

  async resolveBotUserId(): Promise<number | null> {
    if (this._botUserId != null) return this._botUserId;
    const slug = this._appSlug;
    if (!slug) return null;
    const login = `${slug}[bot]`;
    const baseUrl = this.apiHost ? `https://${this.apiHost}/api/v3` : 'https://api.github.com';
    try {
      const res = await this.fetchNative(`${baseUrl}/users/${encodeURIComponent(login)}`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { id?: number };
      if (typeof data.id === 'number') {
        this._botUserId = data.id;
        return data.id;
      }
    } catch {
      return null;
    }
    return null;
  }

  // ── Star ─────────────────────────────────────────────────────────

  async starRepo(repo: string) {
    return this.put(`/user/starred/${repo}`);
  }

  async unstarRepo(repo: string) {
    return this.del(`/user/starred/${repo}`);
  }

  async isStarred(repo: string): Promise<boolean> {
    const r = await this.request({ method: 'GET', path: `/user/starred/${repo}` });
    return r.ok;
  }

  // ── Fork ─────────────────────────────────────────────────────────

  async forkRepo(repo: string) {
    return this.post(`/repos/${repo}/forks`);
  }

  // ── GitHub App JWT + Installation Token ──────────────────────────

  /**
   * #1250 b111: a failure reason without this client's credentials (private key, JWT, tokens), as
   * one bounded line. Masked first, then cut: a secret across the cut is not half kept.
   */
  safeReason(text: string): string {
    // This client's exact credentials first, then the repository-wide rules (`Authorization: token …`, `token=…`).
    const installationTokens = Array.from(this._installationTokens.values(), entry => entry.token);
    const masked = redactSecretText(redactGithubSecrets(text, [
      this._appAuth?.privateKey,
      this._resolvedKey ?? undefined,
      this.token,
      ...installationTokens,
    ]))
      .replace(/\s+/g, ' ').trim();
    return masked.length > MAX_REASON_CHARS ? `${masked.slice(0, MAX_REASON_CHARS)}…` : masked;
  }

  /** 解析私钥：PEM字符串 或 文件路径 */
  private resolvePrivateKey(): string {
    if (this._resolvedKey) return this._resolvedKey;
    if (!this._appAuth) throw new Error('未配置 App 认证');
    let key = this._appAuth.privateKey;
    if (!key.includes('-----BEGIN')) {
      // 当作文件路径读取
      key = fs.readFileSync(key, 'utf-8');
    }
    this._resolvedKey = key;
    return key;
  }

  /** 生成 GitHub App JWT（有效期 10 分钟） */
  static createJWT(appId: string | number, privateKey: string): string {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({
      iat: now - 60,
      exp: now + 600,
      iss: Number(appId),
    })).toString('base64url');
    const signature = crypto
      .sign('sha256', Buffer.from(`${header}.${payload}`), privateKey)
      .toString('base64url');
    return `${header}.${payload}.${signature}`;
  }

  /** 使用 JWT 获取指定 Installation 的 Access Token（有效期 1 小时） */
  async refreshInstallationToken(installationId: number, { signal }: GhRequestLifetime = {}): Promise<void> {
    signal?.throwIfAborted();
    if (!this._appAuth) throw new Error('未配置 App 认证');
    const key = this.resolvePrivateKey();
    const jwt = GhClient.createJWT(this._appAuth.appId, key);
    const baseUrl = this.apiHost
      ? `https://${this.apiHost}/api/v3`
      : 'https://api.github.com';
    const res = await this.fetchNative(
      `${baseUrl}/app/installations/${installationId}/access_tokens`,
      {
        method: 'POST', signal,
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: 'application/vnd.github+json',
        },
      },
    );
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Installation Token 获取失败 (${res.status}): ${body}`);
    }
    const data = (await res.json()) as { token: string; expires_at: string };
    signal?.throwIfAborted();
    this.token = data.token;
    this._installationTokens.set(installationId, {
      token: data.token,
      expiresAt: new Date(data.expires_at).getTime(),
    });
  }

  /** 发现所有 App 安装及其可访问的仓库 */
  async syncInstallations({ signal }: GhRequestLifetime = {}): Promise<void> {
    signal?.throwIfAborted();
    if (!this._appAuth) return;
    try {
      const key = this.resolvePrivateKey();
      const jwt = GhClient.createJWT(this._appAuth.appId, key);
      const baseUrl = this.apiHost ? `https://${this.apiHost}/api/v3` : 'https://api.github.com';
      const listRes = await this.fetchNative(`${baseUrl}/app/installations`, {
        headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json' }, signal,
      });
      if (!listRes.ok) {
        const errBody = await listRes.text();
        throw new Error(`列出安装失败: ${listRes.status} - ${errBody}`);
      }
      const installations = (await listRes.json()) as Array<{
        id: number; account: { login: string; type: string }; target_type: string;
      }>;
      signal?.throwIfAborted();
      this._allInstallations = installations;
      this._repoToInstallation.clear();
      this._installationRepos.clear();
      this._installationSyncErrors.clear();
      const instErrors: string[] = [];
      for (const inst of installations) {
        try {
          await this.refreshInstallationToken(inst.id, { signal });
          const cached = this._installationTokens.get(inst.id);
          if (!cached) {
            throw new Error('Installation Token 不可用');
          }
          const repoRes = await this.fetchNative(`${baseUrl}/installation/repositories?per_page=100`, {
            headers: { Authorization: `Bearer ${cached.token}`, Accept: 'application/vnd.github+json' }, signal,
          });
          if (!repoRes.ok) {
            const errBody = await repoRes.text().catch(() => '');
            throw new Error(`获取安装仓库失败 (${repoRes.status}): ${githubErrorMessage(errBody)}`);
          }
          const data = (await repoRes.json()) as {
            repositories: Array<{ full_name: string; private?: boolean; default_branch?: string }>;
          };
          signal?.throwIfAborted();
          const repos: GitHubInstallationRepoSummary[] = [];
          for (const repo of data.repositories) {
            this._repoToInstallation.set(repo.full_name.toLowerCase(), inst.id);
            repos.push({
              fullName: repo.full_name,
              private: Boolean(repo.private),
              ...(typeof repo.default_branch === 'string' && repo.default_branch
                ? { defaultBranch: repo.default_branch }
                : {}),
            });
          }
          this._installationRepos.set(inst.id, repos);
        } catch (instError: unknown) {
          signal?.throwIfAborted(); this.executionSignal?.throwIfAborted();
          const reason = this.safeReason(instError instanceof Error ? instError.message : String(instError)) || '安装同步失败';
          this._installationSyncErrors.set(inst.id, reason);
          instErrors.push(`#${inst.id} (${inst.account?.login || 'unknown'}): ${reason}`);
        }
      }
      this._lastSyncTime = Date.now();
      this._lastSyncError = instErrors.length > 0 ? this.safeReason(instErrors.join('; ')) : null;
    } catch (error) {
      signal?.throwIfAborted(); this.executionSignal?.throwIfAborted();
      this._lastSyncError = this.safeReason(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /** 当前是否使用 App 认证 */
  get isAppAuth(): boolean { return !!this._appAuth; }

  /** 所有已发现的安装 */
  get installations() { return this._allInstallations; }

  /** 上次同步安装的时间戳 (ms) */
  get lastSyncTime(): number { return this._lastSyncTime; }

  /** 上次同步安装的脱敏错误摘要 */
  get lastSyncError(): string | null { return this._lastSyncError; }

  /** 最近观测到的 API Rate Limit 快照 */
  get rateLimit(): GitHubRateLimitSnapshot | null {
    return this._rateLimit ? { ...this._rateLimit } : null;
  }

  /** 汇总已发现的安装、授权仓库与 Token 状态（不含明文 Token） */
  getInstallationsSummary(now = Date.now()): GitHubInstallationSummary[] {
    return this._allInstallations.map((inst) => {
      const cached = this._installationTokens.get(inst.id);
      let tokenStatus: GitHubInstallationTokenStatus = 'none';
      if (cached) {
        if (cached.expiresAt <= now) tokenStatus = 'expired';
        else if (cached.expiresAt - now <= 10 * 60_000) tokenStatus = 'expiring';
        else tokenStatus = 'valid';
      }
      const repos = (this._installationRepos.get(inst.id) ?? []).map((repo) => ({ ...repo }));
      const syncError = this._installationSyncErrors.get(inst.id);
      return {
        id: inst.id,
        accountLogin: inst.account?.login || `installation-${inst.id}`,
        accountType: inst.account?.type || inst.target_type || 'Unknown',
        targetType: inst.target_type || inst.account?.type || 'Unknown',
        tokenStatus,
        ...(cached ? { tokenExpiresAt: cached.expiresAt } : {}),
        repos,
        repoCount: repos.length,
        ...(syncError ? { syncError } : {}),
      };
    });
  }

  /** 验证当前 App 凭据是否有效，并尽力同步 Installations 与 Rate Limit */
  async verifyAppCredentials({ signal }: GhRequestLifetime = {}): Promise<{
    ok: boolean;
    appName?: string;
    appSlug?: string;
    botLogin?: string;
    message: string;
    syncError?: string;
    installations: GitHubInstallationSummary[];
    rateLimit: GitHubRateLimitSnapshot | null;
  }> {
    if (!this._appAuth) {
      return {
        ok: false,
        message: '未配置 App 认证（缺少 App ID 或 Private Key）',
        installations: [],
        rateLimit: this.rateLimit,
      };
    }
    try {
      const key = this.resolvePrivateKey();
      const jwt = GhClient.createJWT(this._appAuth.appId, key);
      const baseUrl = this.apiHost ? `https://${this.apiHost}/api/v3` : 'https://api.github.com';
      const appRes = await this.fetchNative(`${baseUrl}/app`, {
        headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json' },
        signal,
      });
      if (!appRes.ok) {
        const errBody = await appRes.text().catch(() => '');
        return {
          ok: false,
          message: this.safeReason(`App 凭据验证失败 (${appRes.status}): ${githubErrorMessage(errBody)}`),
          installations: [],
          rateLimit: this.rateLimit,
        };
      }
      const appData = (await appRes.json()) as { name?: string; slug?: string; client_id?: string };
      const appSlug = appData.slug || undefined;
      const appName = appData.name || appSlug || undefined;
      const botLogin = appSlug || appName ? `${appSlug || appName}[bot]` : undefined;
      if (botLogin) this._user = botLogin;
      this._appSlug = appSlug ?? null;
      if (appData.client_id) this._clientId = appData.client_id;

      try {
        await this.syncInstallations({ signal });
      } catch {
        signal?.throwIfAborted();
        this.executionSignal?.throwIfAborted();
        // /app 已校验通过；安装同步失败时仍返回基础 App 信息和脱敏错误
      }
      await this.refreshRateLimit({ signal }).catch(() => null);
      const installations = this.getInstallationsSummary();
      const repoCount = installations.reduce((sum, item) => sum + item.repoCount, 0);
      const baseMessage = botLogin
        ? `GitHub App ${botLogin} 验证通过`
        : 'GitHub App 凭据验证通过';
      const syncWarning = this._lastSyncError ? `；同步警告：${this._lastSyncError}` : '';
      return {
        ok: true,
        ...(appName ? { appName } : {}),
        ...(appSlug ? { appSlug } : {}),
        ...(botLogin ? { botLogin } : {}),
        message: `${baseMessage}（${installations.length} 个安装，${repoCount} 个仓库）${syncWarning}`,
        ...(this._lastSyncError ? { syncError: this._lastSyncError } : {}),
        installations,
        rateLimit: this.rateLimit,
      };
    } catch (error) {
      signal?.throwIfAborted(); this.executionSignal?.throwIfAborted();
      return {
        ok: false,
        message: this.safeReason((error instanceof Error ? error.message : String(error)) || 'App 认证失败'),
        installations: [],
        rateLimit: this.rateLimit,
      };
    }
  }

  /** 主动查询 GitHub API Rate Limit（需要有效 Token 时附带鉴权头） */
  async refreshRateLimit({ signal }: GhRequestLifetime = {}): Promise<GitHubRateLimitSnapshot | null> {
    signal?.throwIfAborted();
    const now = Date.now();
    let activeToken = this.token;
    if (!activeToken) {
      for (const cached of this._installationTokens.values()) {
        if (cached.expiresAt > now) {
          activeToken = cached.token;
          break;
        }
      }
    }
    if (!activeToken && this._appAuth) {
      // App 尚未持有任何可用的 Installation Token 时无法请求 /rate_limit
      return this.rateLimit;
    }
    const baseUrl = this.apiHost ? `https://${this.apiHost}/api/v3` : 'https://api.github.com';
    try {
      const res = await this.fetchNative(`${baseUrl}/rate_limit`, {
        headers: {
          Accept: 'application/vnd.github+json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        signal,
      });
      if (!res.ok) return this.rateLimit;
      const body = (await res.json().catch(() => null)) as {
        resources?: { core?: { limit?: number; remaining?: number; reset?: number } };
        rate?: { limit?: number; remaining?: number; reset?: number };
      } | null;
      const core = body?.resources?.core ?? body?.rate;
      if (core && typeof core.limit === 'number' && typeof core.remaining === 'number' && typeof core.reset === 'number') {
        this._rateLimit = {
          limit: core.limit,
          remaining: core.remaining,
          resetAt: core.reset * 1000,
          resource: 'core',
          updatedAt: Date.now(),
        };
      }
      return this.rateLimit;
    } catch (error) {
      signal?.throwIfAborted(); this.executionSignal?.throwIfAborted();
      void error;
      return this.rateLimit;
    }
  }

  /** App 的 slug（verifyAuth 后可用） */
  private _appSlug: string | null = null;
  get appSlug(): string | null { return this._appSlug; }

  /** App 的 client_id（verifyAuth 后从 /app 获取，用于 Device Flow） */
  private _clientId: string | null = null;
  /** Bot 机器用户 numeric id（/users/{slug}[bot]） */
  private _botUserId: number | null = null;

  /** 确保 App 认证的 Installation Token 对指定 repo 有效，并返回 token */
  async ensureInstallationTokenForRepo(repo: string): Promise<string | undefined> {
    if (!this._appAuth) return this.token;
    await this.ensureTokenForRepo(repo);
    return this.token;
  }
  get clientId(): string | null { return this._clientId; }

  // ── 事件轮询 ─────────────────────────────────────────────────────

  /**
   * 获取仓库事件（支持 ETag 条件请求）
   * @returns events 数组 + 新 etag；若 304 未修改则 events 为空
   */
  async listRepoEvents(
    repo: string,
    etag?: string,
  ): Promise<{ events: any[]; etag: string | null }> {
    const token = await this.ensureTokenForRepo(repo);
    const args = ['api', `/repos/${repo}/events?per_page=30`, '--method', 'GET', '--include'];
    if (etag) args.push('-H', `If-None-Match: ${etag}`);
    try {
      const raw = await this.exec({ args, token });
      // --include 输出包含 HTTP 头 + 空行 + body
      const sepIdx = raw.indexOf('\r\n\r\n');
      const headerPart = sepIdx >= 0 ? raw.slice(0, sepIdx) : '';
      const bodyPart = sepIdx >= 0 ? raw.slice(sepIdx + 4) : raw;
      const newEtag = headerPart.match(/etag:\s*"?([^"\r\n]+)"?/i)?.[1] || null;
      let events: any[];
      try { events = JSON.parse(bodyPart); } catch { events = []; }
      return { events: Array.isArray(events) ? events : [], etag: newEtag };
    } catch (err: unknown) {
      // 304 Not Modified — gh 会以非 0 退出码返回
      const ghErr = err instanceof Error ? (err as Error & { stderr?: string; exitCode?: number }) : null;
      if (ghErr?.stderr?.includes('304') || (ghErr as { exitCode?: number } | null)?.exitCode === 1) {
        return { events: [], etag: etag || null };
      }
      throw err;
    }
  }

  // ── Device Flow OAuth（多用户绑定） ──────────────────────────────

  /**
   * 第一步：请求设备码
   * GitHub App 不需要 scope 参数（权限由 App 设置决定），OAuth App 可传 scope。
   * 注意：Device Flow 端点在 github.com（而非 api.github.com），需确保网络可达。
   * @returns device_code, user_code, verification_uri, expires_in, interval
   */
  static async deviceFlowRequestCode(clientId: string, host?: string): Promise<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    expires_in: number;
    interval: number;
  }> {
    const baseUrl = host ? `https://${host}` : 'https://github.com';
    const url = `${baseUrl}/login/device/code`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ client_id: clientId }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e);
      const errCause = e instanceof Error ? (e as any).cause?.code : undefined;
      throw new Error(
        `Device Flow 请求失败: 无法连接 ${baseUrl} (${errCause || errMsg})。` +
        `Device Flow 需要访问 github.com（非 api.github.com），请检查网络/代理设置。`,
      );
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const hint = res.status === 400
        ? ' (请确认 GitHub App 已启用 Device Flow: Settings → Developer settings → GitHub Apps → General)'
        : '';
      throw new Error(`Device Flow 请求失败: ${res.status}${body ? ' — ' + body : ''}${hint}`);
    }
    return res.json();
  }

  /**
   * 第二步：轮询等待用户授权。
   * 可通过 `signal` 取消；单次请求有超时；网络/JSON 等瞬时错误会重试到设备码过期为止。
   */
  static async deviceFlowPollToken({
    clientId,
    deviceCode,
    interval = 5,
    expiresIn = 900,
    host,
    signal,
    requestTimeoutMs = 15_000,
  }: GhDeviceFlowPollRequest): Promise<GhDeviceFlowPollResult> {
    const baseUrl = host ? `https://${host}` : 'https://github.com';
    const deadline = Date.now() + expiresIn * 1000;
    let pollInterval = interval * 1000;

    while (true) {
      if (signal?.aborted) return { status: 'aborted' };
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { status: 'expired' };
      if (!await abortableDelay(Math.min(pollInterval, remaining), signal)) return { status: 'aborted' };
      if (Date.now() >= deadline) return { status: 'expired' };

      let data: Record<string, unknown>;
      try {
        const timeout = AbortSignal.timeout(requestTimeoutMs);
        const res = await fetch(`${baseUrl}/login/oauth/access_token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify({
            client_id: clientId,
            device_code: deviceCode,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        data = await res.json() as Record<string, unknown>;
      } catch {
        if (signal?.aborted) return { status: 'aborted' };
        // Transient network / timeout / non-JSON response: keep polling until the deadline.
        continue;
      }
      if (!data || typeof data !== 'object') continue;
      if (typeof data.access_token === 'string' && data.access_token) {
        return {
          status: 'authorized',
          access_token: data.access_token,
          token_type: typeof data.token_type === 'string' ? data.token_type : 'bearer',
          scope: typeof data.scope === 'string' ? data.scope : '',
        };
      }
      if (data.error === 'authorization_pending') continue;
      if (data.error === 'slow_down') {
        const next = Number(data.interval);
        pollInterval = (Number.isFinite(next) && next > 0 ? next : pollInterval / 1000 + 5) * 1000;
        continue;
      }
      if (data.error === 'expired_token') return { status: 'expired' };
      if (data.error === 'access_denied') return { status: 'denied' };
      if (typeof data.error === 'string') {
        return { status: 'error', error: typeof data.error_description === 'string' ? data.error_description : data.error };
      }
      // No token and no error (e.g. a 5xx JSON body): treat as transient.
    }
  }
}

export interface GhDeviceFlowPollRequest {
  readonly clientId: string;
  readonly deviceCode: string;
  /** Seconds between polls (GitHub default 5). */
  readonly interval?: number;
  /** Seconds until the device code expires (GitHub default 900). */
  readonly expiresIn?: number;
  readonly host?: string;
  readonly signal?: AbortSignal;
  readonly requestTimeoutMs?: number;
}

export type GhDeviceFlowPollResult =
  | { readonly status: 'authorized'; readonly access_token: string; readonly token_type: string; readonly scope: string }
  | { readonly status: 'expired' | 'denied' | 'aborted' }
  | { readonly status: 'error'; readonly error: string };

/** Resolves true after `ms`, or false as soon as `signal` aborts. */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(false); return; }
    const onAbort = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(true); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Longest failure reason {@link GhClient.safeReason} returns (#1250 b111). */
const MAX_REASON_CHARS = 400;

/**
 * GitHub API error bodies are JSON `{ message }`; anything else is kept as one line. Not cut here:
 * `safeReason` bounds it once it is masked (#1250 b111).
 */
export function githubErrorMessage(body: string): string {
  let text = body;
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (parsed && typeof parsed.message === 'string') text = parsed.message;
  } catch { /* not JSON */ }
  return text.replace(/\s+/g, ' ').trim() || 'unknown';
}

const X_ACCESS_TOKEN_PREFIX = 'x-access-token:';

/** Masks `x-access-token:<token>@` credentials in strict O(n) linear time without regex backtracking. */
function redactXAccessTokenUrls(text: string): string {
  const lower = text.toLowerCase();
  let cursor = 0;
  let match = lower.indexOf(X_ACCESS_TOKEN_PREFIX, cursor);
  if (match === -1) return text;
  let out = '';
  while (match !== -1) {
    const tokenStart = match + X_ACCESS_TOKEN_PREFIX.length;
    let end = tokenStart;
    while (end < text.length) {
      const ch = text[end];
      if (ch === '@' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') break;
      end += 1;
    }
    if (end > tokenStart && text[end] === '@') {
      out += text.slice(cursor, tokenStart) + '***@';
      cursor = end + 1;
    } else {
      out += text.slice(cursor, end);
      cursor = end;
    }
    match = lower.indexOf(X_ACCESS_TOKEN_PREFIX, cursor);
  }
  return out + text.slice(cursor);
}

/** Masks the given secret values and anything token-shaped (PEM blocks, JWTs, GitHub tokens, Bearer). */
export function redactGithubSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim().length >= 4) out = out.split(secret.trim()).join('***');
  }
  return redactXAccessTokenUrls(out)
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g, '***')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/g, '***')
    .replace(/\b(?:ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{8,}/g, '***')
    .replace(/\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    // A credential after `token` holds a digit (JWTs and GitHub tokens are masked above):
    // `token expiration`, `token authentication` are words, not credentials (#1250 b111).
    .replace(/\b(token)\s+(?=[A-Za-z._~+/=-]{0,256}\d)[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***');
}

/**
 * `gh` makes one attempt and prints a DNS failure as `error connecting to <host>`; every other
 * connect-phase failure carries Go's `dial tcp` (also behind a proxy). A connection that was opened
 * and then lost has neither, so its outcome stays unknown.
 */
export function isGhUnreachable(data: unknown): boolean {
  const message = (data as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && (/^error connecting to \S+\s/u.test(message)
    || /^\w+ "https?:\/\/[^"]*": (?:proxyconnect tcp: )?dial tcp\b/u.test(message));
}

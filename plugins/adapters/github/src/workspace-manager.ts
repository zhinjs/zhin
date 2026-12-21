/**
 * Managed git workspaces for GitHub App Bot development flow.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTranslator, type Locale } from 'zhin.js/i18n';
import { redactGithubSecrets, type GhClient, type GitHubBotIdentity } from './gh-client.js';

const REPO_FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GIT_REF_ILLEGAL_CHARS = new Set('~^:?*[\\`;');

function containsIllegalGitRefCharacter(ref: string): boolean {
  return [...ref].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31
      || code === 127
      || /\s/u.test(character)
      || GIT_REF_ILLEGAL_CHARS.has(character);
  });
}

/**
 * 校验 GitHub "owner/name" 全名，防止路径穿越与 git 选项注入。
 * 返回通过校验的原值，便于调用方直接使用「已消毒」的变量。
 */
export function assertRepoFullName(repo: string, locale?: Locale): string {
  if (
    typeof repo !== 'string' ||
    !REPO_FULL_NAME_RE.test(repo) ||
    repo.split('/').some((seg) => seg === '' || seg.startsWith('-') || /^\.+$/.test(seg))
  ) {
    throw new TypeError(t(locale)('invalidRepo', { value: JSON.stringify(repo) }));
  }
  return repo;
}

/**
 * 校验 git ref 名称，拒绝选项注入（`-` 前缀）与 git 非法字符。
 */
export function assertGitRefName(ref: string, locale?: Locale): string {
  if (typeof ref !== 'string' || ref.length === 0) {
    throw new TypeError(t(locale)('invalidRef', { value: JSON.stringify(ref) }));
  }
  if (
    ref.startsWith('-') ||
    ref.includes('..') ||
    containsIllegalGitRefCharacter(ref) ||
    ref.endsWith('/') ||
    ref.endsWith('.')
  ) {
    throw new TypeError(t(locale)('invalidRef', { value: JSON.stringify(ref) }));
  }
  return ref;
}

export interface ManagedWorkspaceRepo {
  repo: string;
  path: string;
  branch?: string;
  updatedAt?: number;
}

function readGitHeadBranch(repoPath: string): string | undefined {
  try {
    const headRaw = fs.readFileSync(path.join(repoPath, '.git', 'HEAD'), 'utf-8').trim();
    if (headRaw.startsWith('ref: ')) {
      return headRaw.slice(5).replace(/^refs\/heads\//, '');
    }
    return headRaw ? headRaw.slice(0, 8) : undefined;
  } catch {
    return undefined;
  }
}

/** 扫描 workspace_root 下的两级 owner/repo 克隆目录（只读 HEAD，不派生子进程） */
export function scanManagedWorkspaces(rootDir: string, limit = 50): ManagedWorkspaceRepo[] {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const results: ManagedWorkspaceRepo[] = [];
  let ownerEntries: fs.Dirent[];
  try {
    ownerEntries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ownerEntry of ownerEntries) {
    if (!ownerEntry.isDirectory() || ownerEntry.name.startsWith('.')) continue;
    const ownerDir = path.join(rootDir, ownerEntry.name);
    let repoEntries: fs.Dirent[];
    try {
      repoEntries = fs.readdirSync(ownerDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const repoEntry of repoEntries) {
      if (!repoEntry.isDirectory() || repoEntry.name.startsWith('.')) continue;
      const repoPath = path.join(ownerDir, repoEntry.name);
      if (!fs.existsSync(path.join(repoPath, '.git'))) continue;
      let updatedAt: number | undefined;
      try {
        updatedAt = fs.statSync(path.join(repoPath, '.git', 'index')).mtimeMs;
      } catch {
        try {
          updatedAt = fs.statSync(repoPath).mtimeMs;
        } catch {
          updatedAt = undefined;
        }
      }
      results.push({
        repo: `${ownerEntry.name}/${repoEntry.name}`,
        path: repoPath,
        ...(readGitHeadBranch(repoPath) ? { branch: readGitHeadBranch(repoPath) } : {}),
        ...(typeof updatedAt === 'number' ? { updatedAt } : {}),
      });
    }
  }
  results.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return results.slice(0, Math.max(1, limit));
}

export class WorkspaceManager {
  constructor(
    private readonly gh: GhClient,
    private readonly rootDir: string,
  ) {}

  get rootDirectory(): string {
    return this.rootDir;
  }

  listWorkspaces(limit = 50): ManagedWorkspaceRepo[] {
    return scanManagedWorkspaces(this.rootDir, limit);
  }

  getRepoPath(repo: string, locale?: Locale): string {
    repo = assertRepoFullName(repo, locale);
    const [owner, name] = repo.split('/');
    return path.join(this.rootDir, owner, name);
  }

  private redactError(text: string, secrets: readonly (string | undefined)[] = []): string {
    const masked = redactGithubSecrets(text, secrets);
    return typeof this.gh.safeReason === 'function' ? this.gh.safeReason(masked) : masked;
  }

  private runGit(
    cwd: string,
    args: string[],
    env?: NodeJS.ProcessEnv,
    locale?: Locale,
    secrets?: readonly (string | undefined)[],
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const proc = spawn('git', args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...env },
      });
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      proc.stdout.on('data', (d: Buffer) => { stdoutChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
      proc.stderr.on('data', (d: Buffer) => { stderrChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
      proc.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') reject(new Error(t(locale)('missingGit')));
        else reject(new Error(this.redactError(err.message, secrets)));
      });
      proc.on('close', (code) => {
        const stdout = Buffer.concat(stdoutChunks).toString('utf8');
        const stderr = Buffer.concat(stderrChunks).toString('utf8');
        if (code === 0) resolve(stdout);
        else {
          const raw = stderr.trim() || `git ${args.join(' ')} failed (${code})`;
          reject(new Error(this.redactError(raw, secrets)));
        }
      });
    });
  }

  async configureBotGit(repoPath: string, identity: GitHubBotIdentity, locale?: Locale): Promise<void> {
    // Both writes acquire the same .git/config.lock.
    await this.runGit(repoPath, ['config', 'user.name', identity.login], undefined, locale);
    await this.runGit(repoPath, ['config', 'user.email', identity.email], undefined, locale);
  }

  async ensureRepo(repo: string, locale?: Locale): Promise<string> {
    repo = assertRepoFullName(repo, locale);
    if (!this.gh.isAppAuth) {
      throw new Error(t(locale)('appRequired'));
    }
    const token = await this.gh.ensureInstallationTokenForRepo(repo);
    if (!token) throw new Error(t(locale)('repoTokenUnavailable', { repo }));

    const repoPath = this.getRepoPath(repo, locale);
    fs.mkdirSync(path.dirname(repoPath), { recursive: true });

    const identity = await this.gh.getBotIdentity();
    if (!identity) throw new Error(t(locale)('missingIdentity'));

    const cloneUrl = this.gh.buildCloneUrl(repo, token);
    const tokenSecrets = [token, encodeURIComponent(token)];
    if (!fs.existsSync(path.join(repoPath, '.git'))) {
      await this.runGit(path.dirname(repoPath), ['clone', '--', cloneUrl, path.basename(repoPath)], undefined, locale, tokenSecrets);
    } else {
      await this.runGit(repoPath, ['remote', 'set-url', 'origin', cloneUrl], undefined, locale, tokenSecrets);
      await this.runGit(repoPath, ['fetch', 'origin', '--prune'], undefined, locale, tokenSecrets);
    }

    await this.configureBotGit(repoPath, identity, locale);
    return repoPath;
  }

  async checkoutBranch(repo: string, branch: string, baseRef: string, locale?: Locale): Promise<string> {
    repo = assertRepoFullName(repo, locale);
    branch = assertGitRefName(branch, locale);
    baseRef = assertGitRefName(baseRef, locale);
    const repoPath = await this.ensureRepo(repo, locale);
    const localBranches = await this.runGit(repoPath, ['branch', '--list', branch], undefined, locale);
    if (localBranches.trim()) {
      await this.runGit(repoPath, ['checkout', branch], undefined, locale);
      await this.runGit(repoPath, ['pull', '--rebase', '--', 'origin', branch], undefined, locale).catch(async () => {
        await this.runGit(repoPath, ['fetch', '--', 'origin', branch], undefined, locale);
      });
      return repoPath;
    }

    const remoteBranch = await this.runGit(repoPath, ['ls-remote', '--heads', '--', 'origin', branch], undefined, locale);
    if (remoteBranch.trim()) {
      await this.runGit(repoPath, ['checkout', '-B', branch, `origin/${branch}`], undefined, locale);
      return repoPath;
    }

    await this.runGit(repoPath, ['fetch', '--', 'origin', baseRef], undefined, locale);
    await this.runGit(repoPath, ['checkout', '-B', branch, `origin/${baseRef}`], undefined, locale);
    return repoPath;
  }

  async commitAndPush(repo: string, branch: string, message: string, locale?: Locale): Promise<string> {
    repo = assertRepoFullName(repo, locale);
    branch = assertGitRefName(branch, locale);
    const repoPath = this.getRepoPath(repo, locale);
    if (!fs.existsSync(repoPath)) {
      throw new Error(t(locale)('missingWorkspace', { path: repoPath }));
    }

    const token = await this.gh.ensureInstallationTokenForRepo(repo);
    if (!token) throw new Error(t(locale)('missingToken'));
    const tokenSecrets = [token, encodeURIComponent(token)];
    await this.runGit(repoPath, ['remote', 'set-url', 'origin', this.gh.buildCloneUrl(repo, token)], undefined, locale, tokenSecrets);

    const status = await this.runGit(repoPath, ['status', '--porcelain'], undefined, locale);
    if (!status.trim()) return t(locale)('noChanges');

    await this.runGit(repoPath, ['add', '-A'], undefined, locale);
    await this.runGit(repoPath, ['commit', '-m', message], undefined, locale);
    await this.runGit(repoPath, ['push', '-u', 'origin', branch], undefined, locale, tokenSecrets);
    return t(locale)('pushed', { branch });
  }
}
const t = createTranslator({
  "zh-CN": {
    invalidRepo: '非法的仓库全名: {value}',
    invalidRef: '非法的 git ref: {value}',
    missingGit: 'git 未安装',
    appRequired: 'GitHub App 认证未配置，无法托管工作区',
    repoTokenUnavailable: '无法获取 {repo} 的 Installation Token',
    missingIdentity: '无法解析 GitHub App Bot 身份',
    missingWorkspace: '工作区不存在: {path}，请先准备工作区',
    missingToken: 'Installation Token 不可用',
    noChanges: '没有可提交的变更',
    pushed: '已 push 到 origin/{branch}',
  },
  en: {
    invalidRepo: 'Invalid repository name: {value}',
    invalidRef: 'Invalid git ref: {value}',
    missingGit: 'git is not installed',
    appRequired: 'GitHub App authentication is not configured; the workspace is unavailable',
    repoTokenUnavailable: 'Cannot obtain an Installation Token for {repo}',
    missingIdentity: 'Cannot resolve the GitHub App bot identity',
    missingWorkspace: 'Workspace does not exist: {path}. Prepare the workspace first',
    missingToken: 'Installation Token is unavailable',
    noChanges: 'No changes to commit',
    pushed: 'Pushed to origin/{branch}',
  },
});

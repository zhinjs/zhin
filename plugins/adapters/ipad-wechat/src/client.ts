/**
 * IpadWechatClient — owns one `@wchats/ipad` SDK client: login → online run,
 * inbound delivery admission, outbound sends and contact queries.
 *
 * SDK contracts this class keeps (see the SDK's PUBLIC_API.md):
 * - `run()` is the single long-lived owner (login/restore → NewInit → online);
 *   `stop()` + awaiting `run()` before `close()`; `logout()` is never called.
 * - A `message` listener's promise is the ACK: it resolves only after Zhin
 *   admitted the message — accepted it, not finished dispatching it (an Agent
 *   turn may wait for the next delivery); while input is closed it waits instead of failing,
 *   and on stop it rejects so the SDK keeps the delivery for the next run.
 * - Every send uses a fresh `operationId` and is acknowledged only after a
 *   terminal result; an unknown result is reported as `unknown`, never resent.
 */
import { EventEmitter } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CapabilityId } from 'zhin.js';
import {
  createEndpointOperation,
  type EndpointFriend,
  type EndpointGroup,
  type EndpointGroupRequest,
  type EndpointManagement,
  type EndpointManagementRequest,
  type EndpointSendRequest,
  type EndpointSendResult,
  type EndpointTransportState,
} from 'zhin.js/adapter';
import { EndpointDeliveryError, type MediaRef } from '@zhin.js/im';
import {
  fetchOutboundMedia,
  isOutboundMediaRefused,
  outboundMediaNotice,
  type LoginAssist,
  type LoginAssistEndpointIdentity,
  type OutboundMediaFetcher,
} from '@zhin.js/core';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import {
  loadIpadSdk,
  type BusinessDelivery,
  type ContactDirectoryResult,
  type InitResult,
  type IpadClient,
  type IpadSdk,
  type LoginStep,
  type LongLinkDelivery,
  type MessageContext,
  type RunResult,
} from './sdk.js';
import { loginErrorCode, IpadWechatLoginReporter } from './login.js';
import {
  ADAPTER_KEY,
  isGroupId,
  planOutbound,
  projectInbound,
  type ResolvedIpadWechatConfig,
} from './protocol.js';

const INBOUND_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
const DIRECTORY_CACHE_MS = 10 * 60 * 1000;
const QR_FILE = 'login-qrcode.png';
const SAVED_QR_FALLBACK_TTL_MS = 4 * 60 * 1000;
/**
 * Finite QR login results that leave the account directory unable to log in again: the SDK keeps
 * the last QR step and replays it on every `run()` (`expired` / `rejected` again, or polling a QR
 * that is about to expire), and has no public way to request a new one. `verification_required`
 * and `init_rejected` are not here: their saved state is what the verification page resumes.
 */
const ABANDONED_QR_STATUSES: ReadonlySet<string> = new Set(['expired', 'timeout', 'qr_rejected', 'trust_rejected', 'rejected']);

export interface IpadWechatEndpointOptions {
  readonly id: CapabilityId;
  readonly config: ResolvedIpadWechatConfig;
  /** Test / embedding: the SDK module (default: dynamic import of `@wchats/ipad`). */
  readonly sdk?: IpadSdk | (() => Promise<IpadSdk>);
  readonly loginAssist?: LoginAssist;
  readonly endpointIdentity?: LoginAssistEndpointIdentity;
  readonly signal?: AbortSignal;
  /** Downloads outbound media URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

/** The finite login ended without an online session (verification, rejection, risk …). */
export class IpadWechatLoginError extends Error {
  constructor(readonly status: string, message: string) {
    super(message);
    this.name = 'IpadWechatLoginError';
  }
}

type Deferred = { promise: Promise<void>; resolve(): void; reject(error: unknown): void; settled: boolean };
function deferred(): Deferred {
  let resolve!: () => void; let reject!: (error: unknown) => void;
  const state: Deferred = {
    promise: new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }),
    resolve: () => { if (!state.settled) { state.settled = true; resolve(); } },
    reject: (error) => { if (!state.settled) { state.settled = true; reject(error); } },
    settled: false,
  };
  state.promise.catch(() => undefined);
  return state;
}

function describe(error: unknown): string {
  if (error instanceof Error) return (error as { code?: string }).code ?? error.message;
  return String(error);
}

/** Chinese, actionable Console text for a start failure (no paths, no credentials). */
export function startFailureMessage(error: unknown): string {
  if (error instanceof IpadWechatLoginError) return error.message;
  const codes: string[] = [];
  for (let current: unknown = error, depth = 0; current && depth < 4; current = (current as { cause?: unknown }).cause, depth += 1) {
    if (typeof current !== 'object') break;
    const { code, message } = current as { code?: unknown; message?: unknown };
    if (typeof code === 'string') codes.push(code);
    if (typeof message === 'string') codes.push(message);
  }
  const text = codes.join(' ');
  if (/cannot load @wchats\/ipad|ERR_MODULE_NOT_FOUND|SIGN_MODULE_MISSING/u.test(text)) {
    return '没有安装微信 iPad SDK：在机器人项目里安装 @wchats/ipad 和 @wchats/ipad-sign（两者版本一致，需要 GitHub Packages 访问令牌），然后重启账号';
  }
  if (/SIGN_NATIVE_UNAVAILABLE/u.test(text)) {
    return '签名模块不支持当前平台：只支持 macOS arm64/x64 与 Linux x64/arm64（glibc），Alpine 等 musl 系统不支持';
  }
  if (/STATE_IN_USE/u.test(text)) {
    return '账号目录正被另一个进程使用：同一个 dataDir 同时只能交给一个 Zhin 进程，先停掉另一个再重启账号';
  }
  if (/LONG_LINK_ACTIVE|CLIENT_BUSY/u.test(text)) return '上一次登录还没结束，稍等几秒再重试';
  return `微信 iPad 账号启动失败（${describe(error)}），详情见 zhin logs`;
}

function resolveQrExpiresAt(output: { expires_at?: number | null }, fallbackTimeoutMs: number): number {
  const raw = output.expires_at;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    if (raw >= 1e12) return raw;
    if (raw >= 1e9) return raw * 1000;
    return Date.now() + raw * 1000;
  }
  return Date.now() + fallbackTimeoutMs;
}

export class IpadWechatClient extends EventEmitter {
  readonly #options: IpadWechatEndpointOptions;
  readonly #logger: ReturnType<typeof getAdapterLogger>;
  readonly #login: IpadWechatLoginReporter;
  #sdk?: IpadSdk;
  #client?: IpadClient;
  #run?: Promise<void>;
  #runAbort?: AbortController;
  #attemptAbort?: AbortController;
  #reloginRequested = false;
  /** The SDK delivered QR steps in this login (a first QR login, not a restore). */
  #qrLogin = false;
  /** A QR has been shown in the current Console login flow. */
  #qrShown = false;
  /** Move the unfinished QR login state aside once the SDK client is closed. */
  #abandonLogin = false;
  #ready?: Deferred;
  #state: EndpointTransportState = 'idle';
  #open = false;
  #openWaiters: Array<() => void> = [];
  #stopping = false;
  #disconnecting?: Promise<void>;
  #detach: Array<() => void> = [];
  #directory?: { at: number; result: Promise<ContactDirectoryResult> };

  protected readonly endpointManagement: EndpointManagement = createIpadWechatManagement(() => this);

  constructor(options: IpadWechatEndpointOptions) {
    super();
    this.#options = options;
    this.#logger = getAdapterLogger(ADAPTER_KEY, options.config.id);
    this.#login = new IpadWechatLoginReporter({
      endpointKey: options.config.id,
      ...(options.loginAssist ? { assist: options.loginAssist } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.endpointIdentity ? { endpointIdentity: options.endpointIdentity } : {}),
    });
  }

  /** #1250: downloaded inbound images live only under `<dataDir>/media/inbound`; the Agent reads nothing else. */
  protected readonly endpointInboundMedia: import('zhin.js/adapter').EndpointInboundMediaPort = Object.freeze({
    roots: () => [path.join(this.#options.config.dataDir, 'media', 'inbound')],
  });

  protected configName(): string { return this.#options.config.id; }
  get transportState(): EndpointTransportState { return this.#state; }
  /** Logged-in wxid, once known. */
  get account(): string | null { return this.#client?.account ?? null; }
  /** The underlying SDK client (for plugins that need SDK-only features). */
  get sdkClient(): IpadClient | undefined { return this.#client; }

  // Framework hooks overridden by the Endpoint (kept protocol-only here).
  protected receiveInboundCallback<T>(receive: () => T | Promise<T>): Promise<T> {
    try { return Promise.resolve(receive()); } catch (error) { return Promise.reject(error); }
  }
  /** Resolves once the Runtime accepted the event, never after its dispatch (#1250 adapter-inbound-deadlock). */
  protected publishAccepted(name: string, payload: unknown): Promise<unknown> { this.emit(name, payload); return Promise.resolve(); }
  /** A dispatch that failed after the delivery was ACKed is not redelivered; keep it in the log. */
  protected reportDispatch(dispatched: Promise<unknown>, target: string): void {
    void dispatched.catch((error: unknown) => {
      this.#logger.warn(formatCompact({ op: 'dispatch', ok: false, target, error: describe(error) }));
    });
  }
  protected publishPlatform(name: string, event: unknown): Promise<unknown> { this.emit(name, event); return Promise.resolve(); }
  protected inboundConversation(conversation: Readonly<{ kind: 'private' | 'group'; id: string }>): unknown { return conversation; }
  protected reportSelf(_account: string | null): void {}

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  protected async connectTransport(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.#run) return this.#ready?.promise;
    this.#state = 'connecting';
    this.#stopping = false;
    this.#disconnecting = undefined;
    this.#abandonLogin = false;
    const { config } = this.#options;
    // The Console login panel follows the whole start, so a missing SDK or a busy directory
    // is shown there with its reason instead of only a generic start failure.
    this.#beginLogin();
    try {
      this.#sdk = await this.#loadSdk();
      await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
      signal?.throwIfAborted();
      this.#client = await this.#sdk.createClient({ dataDir: config.dataDir, signConfig: { mode: 'local' } });
      this.#attach(this.#client);
      void this.#sweepInboundMedia();
      this.#runAbort = new AbortController();
      this.#ready = deferred();
      this.#run = this.#runLoop(this.#client, this.#runAbort.signal);
      const abort = () => this.#ready?.reject(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
      try { await this.#ready.promise; } finally { signal?.removeEventListener('abort', abort); }
      this.#logger.info(formatCompact({ op: 'connect', endpoint: config.id, account: this.account ?? 'unknown' }));
    } catch (error) {
      // A failed run already reported its outcome; this covers failures before the run.
      if (!this.#stopping && !signal?.aborted && !this.#runFailed) this.#login.fail('unknown', startFailureMessage(error));
      await this.disconnectTransport();
      this.#logger.error(formatCompact({ op: 'connect', ok: false, error: describe(error) }));
      throw error;
    }
  }

  #runFailed = false;

  #beginLogin(): void {
    this.#qrLogin = false;
    this.#qrShown = false;
    this.#runFailed = false;
    this.#login.connecting();
  }

  async #loadSdk(): Promise<IpadSdk> {
    const source = this.#options.sdk;
    if (!source) return loadIpadSdk();
    return typeof source === 'function' ? source() : source;
  }

  #attach(client: IpadClient): void {
    const on = <A extends unknown[]>(event: string, listener: (...args: A) => unknown) => {
      (client.on as (event: string, listener: (...args: A) => unknown) => unknown)(event, listener);
      this.#detach.push(() => (client.off as (event: string, listener: (...args: A) => unknown) => unknown)(event, listener));
    };
    on('message', (message: MessageContext) => this.#onMessage(message));
    on('online.ready', () => {
      this.#qrLogin = false;
      this.#state = 'open';
      this.reportSelf(client.account);
      this.#login.online();
      this.#ready?.resolve();
      void this.#platform('system.online', { account: client.account });
    });
    on('online.reconnecting', (value: { attempt: number; error: string }) => {
      this.#state = 'reconnecting';
      this.#logger.warn(formatCompact({ op: 'reconnecting', attempt: value.attempt, error: value.error }));
    });
    on('online.stopped', () => { if (!this.#stopping) this.#state = 'closed'; });
    on('session.blocked', (block: unknown) => {
      this.#logger.warn(formatCompact({ op: 'session_blocked' }));
      void this.#platform('session.blocked', block);
    });
    // EventEmitter throws on an unhandled 'error'; keep it in the log.
    on('error', (error: Error) => this.#logger.error(formatCompact({ op: 'sdk_error', error: describe(error) })));
  }

  async #runLoop(client: IpadClient, signal: AbortSignal): Promise<void> {
    const { config } = this.#options;
    let currentClient = client;
    try {
      for (;;) {
        const attemptAbort = new AbortController();
        this.#attemptAbort = attemptAbort;
        const onOuterAbort = () => attemptAbort.abort(signal.reason);
        if (signal.aborted) attemptAbort.abort(signal.reason);
        else signal.addEventListener('abort', onOuterAbort, { once: true });
        let result: RunResult | undefined;
        try {
          result = await currentClient.run({
            signal: attemptAbort.signal,
            timeoutMillis: config.loginTimeoutMs,
            pollIntervalMillis: config.qrPollIntervalMs,
            reconnect: config.reconnect,
            ...(config.heartbeatIntervalSeconds ? { heartbeatIntervalSeconds: config.heartbeatIntervalSeconds } : {}),
            onLoginStep: step => this.#onLoginStep(step),
            onInitPage: page => this.#onInitPage(page),
            onDelivery: delivery => this.#onDelivery(delivery),
            onLongLinkEvent: delivery => this.#onLongLinkEvent(delivery),
          });
        } catch (runError) {
          if (!this.#reloginRequested || this.#stopping || signal.aborted) throw runError;
        } finally {
          signal.removeEventListener('abort', onOuterAbort);
          if (this.#attemptAbort === attemptAbort) this.#attemptAbort = undefined;
        }
        if (this.#stopping || signal.aborted) return;
        if (this.#reloginRequested) {
          this.#reloginRequested = false;
          this.#state = 'connecting';
          for (const detach of this.#detach.splice(0)) detach();
          // An unfinished QR login would only resume the same QR: start over for a new one.
          const abandon = this.#qrLogin;
          let closed = true;
          try { await currentClient.close(); } catch { closed = false; /* best-effort close before new login attempt */ }
          if (this.#stopping || signal.aborted) return;
          if (abandon && closed) await this.#abandonLoginState();
          if (this.#stopping || signal.aborted) return;
          const sdk = this.#sdk ?? await this.#loadSdk();
          this.#sdk = sdk;
          const next = await sdk.createClient({ dataDir: config.dataDir, signConfig: { mode: 'local' } });
          if (this.#stopping || signal.aborted) {
            // A stop arrived while the new client was created: disconnect only closes the old one.
            await Promise.resolve(next.close()).catch(() => undefined);
            return;
          }
          currentClient = next;
          this.#client = currentClient;
          this.#attach(currentClient);
          this.#beginLogin();
          continue;
        }
        if (result?.status === 'login_incomplete') {
          const status = result.login.status;
          if (status === 'verification_required' && await this.#verify(currentClient, signal)) continue;
          // The next start must get a new QR instead of replaying this one (see ABANDONED_QR_STATUSES).
          // Never after the QR was authenticated: a timeout during NewInit resumes the logged-in account.
          if (result.login.method === 'qr' && ABANDONED_QR_STATUSES.has(status)
            && result.login.auth?.output?.status?.kind !== 'authenticated') this.#abandonLogin = true;
          throw new IpadWechatLoginError(status, loginFailureMessage(status, Boolean(this.#options.config.verification)));
        }
        throw new Error('ipad-wechat: the SDK run ended without a stop request');
      }
    } catch (error) {
      if (this.#stopping) return;
      this.#state = 'closed';
      this.#runFailed = true;
      this.#login.fail(error instanceof IpadWechatLoginError ? loginErrorCode(error.status) : 'network', startFailureMessage(error));
      this.#logger.error(formatCompact({ op: 'run', ok: false, error: describe(error) }));
      this.#ready?.reject(error);
      void this.#platform('system.offline', { account: currentClient.account, error: describe(error) });
    }
  }

  /** Log in again after a run that ended; a failure here leaves the account closed and restartable. */
  async #restart(ended: IpadClient, signal: AbortSignal): Promise<void> {
    this.#state = 'connecting';
    this.#directory = undefined;
    this.#beginLogin();
    for (const detach of this.#detach.splice(0)) detach();
    let closed = true;
    try { await ended.close(); } catch { closed = false; /* best-effort close before new login attempt */ }
    if (this.#stopping || signal.aborted) return;
    if (this.#abandonLogin && closed) await this.#abandonLoginState();
    this.#abandonLogin = false;
    let client: IpadClient;
    try {
      this.#sdk ??= await this.#loadSdk();
      client = await this.#sdk.createClient({ dataDir: this.#options.config.dataDir, signConfig: { mode: 'local' } });
    } catch (error) {
      if (this.#stopping || signal.aborted) return;
      this.#state = 'closed';
      this.#runFailed = true;
      this.#login.fail('unknown', startFailureMessage(error));
      this.#logger.error(formatCompact({ op: 'relogin', ok: false, error: describe(error) }));
      return;
    }
    if (this.#stopping || signal.aborted) {
      // A stop arrived while the new client was created: disconnect only closes the old one.
      await Promise.resolve(client.close()).catch(() => undefined);
      return;
    }
    this.#client = client;
    this.#attach(client);
    // A second relogin request during this restart asked for what is starting now.
    this.#reloginRequested = false;
    await this.#runLoop(client, signal);
  }

  /** Open the SDK device-verification page and wait for the person; true when login can continue. */
  async #verify(client: IpadClient, signal: AbortSignal): Promise<boolean> {
    const verification = this.#options.config.verification;
    const create = this.#sdk?.createVerificationServer;
    if (!verification || !create) return false;
    const [key, cert] = await Promise.all([readFile(verification.key), readFile(verification.cert)]);
    const server = await create({
      client, tls: { key, cert }, host: verification.host, port: verification.port,
      ...(verification.publicOrigin ? { publicOrigin: verification.publicOrigin } : {}),
      onInitPage: page => this.#onInitPage(page),
    });
    // The URL is a per-challenge secret: Console + a 0600 file, never the log.
    const urlFile = path.join(this.#options.config.dataDir, 'verification-url.txt');
    await writeFile(urlFile, `${server.url}\n`, { mode: 0o600 });
    this.#login.verification(server.url);
    this.#logger.warn(formatCompact({ op: 'verification_required', page: server.origin, urlFile }));
    const timeout = setTimeout(() => void server.close(), verification.timeoutMs);
    const abort = () => void server.close();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const outcome = await server.completion;
      return outcome === 'initialized' && !signal.aborted;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      await server.close().catch(() => undefined);
      await rm(urlFile, { force: true });
    }
  }

  /**
   * Move an unfinished first QR login aside (`<dataDir>.abandoned-login`, replacing an older one) so
   * the next `createClient` starts a new device trust and QR. Only called for a QR login the SDK
   * itself reported as unfinished, after the client closed: it holds no logged-in session.
   */
  async #abandonLoginState(): Promise<void> {
    const { dataDir } = this.#options.config;
    const target = `${dataDir}.abandoned-login`;
    try {
      await rm(target, { recursive: true, force: true });
      await rename(dataDir, target);
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      this.#logger.info(formatCompact({ op: 'login_state_reset', moved: target }));
    } catch (error) {
      this.#logger.warn(formatCompact({ op: 'login_state_reset', ok: false, error: describe(error) }));
    }
  }

  protected openInput(): void {
    this.#open = true;
    for (const resume of this.#openWaiters.splice(0)) resume();
  }

  protected closeInput(): void { this.#open = false; }

  #waitForOpen(): Promise<void> {
    if (this.#stopping) return Promise.reject(new Error('ipad-wechat endpoint stopping'));
    if (this.#open) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.#openWaiters.push(() => this.#stopping ? reject(new Error('ipad-wechat endpoint stopping')) : resolve());
    });
  }

  protected async reloginTransport(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    this.#options.signal?.throwIfAborted();
    if (this.#stopping) throw new Error('ipad-wechat endpoint stopped');
    if (this.#run && this.#client && this.#runFailed) {
      // The run ended by itself: nothing is left to interrupt, so start a new one.
      this.#runFailed = false;
      this.#run = this.#restart(this.#client, this.#runAbort!.signal);
      return;
    }
    if (this.#run && this.#client) {
      this.#reloginRequested = true;
      this.#login.dispose();
      this.#attemptAbort?.abort(new Error('relogin_requested'));
      try { this.#client.stop(); } catch { /* not running */ }
      return;
    }
    this.#ready = undefined;
    void this.connectTransport(this.#options.signal).catch((error: unknown) => {
      this.#logger.warn(formatCompact({ op: 'relogin', ok: false, error: describe(error) }));
    });
  }

  protected disconnectTransport(): Promise<void> { return this.#disconnecting ??= this.#disconnect(); }

  async #disconnect(): Promise<void> {
    this.#stopping = true;
    this.#reloginRequested = false;
    this.#open = false;
    for (const wake of this.#openWaiters.splice(0)) wake();
    this.#ready?.reject(new Error('ipad-wechat endpoint stopped'));
    const client = this.#client;
    this.#attemptAbort?.abort();
    this.#runAbort?.abort();
    try { client?.stop(); } catch { /* not running */ }
    await this.#run?.catch(() => undefined);
    for (const detach of this.#detach.splice(0)) detach();
    let closed = true;
    try { await client?.close(); }
    catch (error) { closed = false; this.#logger.warn(formatCompact({ op: 'close', ok: false, error: describe(error) })); }
    if (this.#abandonLogin && closed) await this.#abandonLoginState();
    this.#abandonLogin = false;
    this.#login.dispose();
    this.#client = undefined;
    this.#run = undefined;
    this.#directory = undefined;
    this.#state = 'stopped';
    if (client) void this.#platform('system.offline', { account: client.account });
  }

  // -------------------------------------------------------------------------
  // SDK consumers
  // -------------------------------------------------------------------------

  async #onLoginStep(step: LoginStep): Promise<void> {
    const output = step.output as {
      kind: string;
      accepted?: boolean;
      image?: number[] | null;
      phase?: string;
      expires_at?: number | null;
    };
    if (output.kind === 'qr_code' || output.kind === 'qr_status') this.#qrLogin = true;
    // Once WeChat authenticated the QR the directory holds a logged-in account: relogin must resume it.
    if (output.kind === 'manual_auth'
      && (output as { status?: { kind?: string } }).status?.kind === 'authenticated') this.#qrLogin = false;
    if (output.kind === 'qr_code' && output.accepted && output.image) {
      const png = Uint8Array.from(output.image);
      const file = path.join(this.#options.config.dataDir, QR_FILE);
      await writeFile(file, png, { mode: 0o600 });
      const expiresAt = resolveQrExpiresAt(output, this.#options.config.loginTimeoutMs);
      this.#login.qrCode(png, expiresAt);
      this.#qrShown = true;
      this.#logger.info(formatCompact({ op: 'login_qrcode', file }));
    } else if (output.kind === 'qr_status' && output.phase) {
      // A resumed QR login (restart, relogin) replays only the latest status, never the QR step:
      // show the QR saved when it was issued, while it is still valid.
      if (!this.#qrShown && output.phase === 'waiting_scan') await this.#showSavedQr(output);
      this.#login.qrStatus(output.phase);
      this.#logger.info(formatCompact({ op: 'login_qr_status', phase: output.phase }));
    }
  }

  async #showSavedQr(output: { expires_at?: number | null }): Promise<void> {
    const file = path.join(this.#options.config.dataDir, QR_FILE);
    // Without a server expiry, judge the saved QR by when it was written (WeChat QR codes last ~5 minutes).
    const known = typeof output.expires_at === 'number' && Number.isFinite(output.expires_at) && output.expires_at > 0;
    const expiresAt = known
      ? resolveQrExpiresAt(output, this.#options.config.loginTimeoutMs)
      : ((await stat(file).catch(() => undefined))?.mtimeMs ?? 0) + SAVED_QR_FALLBACK_TTL_MS;
    if (expiresAt <= Date.now()) return;
    const png = await readFile(file).catch(() => undefined);
    if (!png?.length) return;
    this.#login.qrCode(new Uint8Array(png), expiresAt);
    this.#qrShown = true;
  }

  /** NewInit pages are handed to plugins as a platform event, then ACKed. */
  async #onInitPage(page: InitResult): Promise<void> {
    await this.#platform('init.page', page);
  }

  /** Non-message sync deliveries: forward, then ACK (an unconsumed one would stop the run). */
  async #onDelivery(delivery: BusinessDelivery): Promise<void> {
    await this.#platform(delivery.kind, delivery);
  }

  async #onLongLinkEvent(delivery: LongLinkDelivery): Promise<void> {
    await this.#platform(`longlink.${delivery.event.kind}`, delivery);
    // As in the SDK's online example: a link error ends this run instead of being ACKed silently.
    if (delivery.event.kind === 'error') throw new Error(`ipad-wechat long link error ${delivery.event.code}`);
  }

  async #platform(name: string, event: unknown): Promise<void> {
    await this.publishPlatform(name, event).catch((error) => {
      this.#logger.debug(formatCompact({ op: 'platform_event', event: name, ok: false, error: describe(error) }));
    });
  }

  async #onMessage(message: MessageContext): Promise<void> {
    if (this.#options.config.ignoreSelfMessages && message.direction === 'outgoing') return;
    for (;;) {
      await this.#waitForOpen();
      try {
        await this.receiveInboundCallback(() => this.#admit(message));
        return;
      } catch (error) {
        // Closed between the wait and admission: wait for the next open. Anything else keeps the
        // SDK delivery unacknowledged (it is redelivered on the next run).
        if (this.#stopping || this.#open) throw error;
      }
    }
  }

  async #admit(message: MessageContext): Promise<void> {
    const imagePath = message.kind === 'image' && message.mediaHandle && this.#options.config.downloadImages
      ? await this.#downloadImage(message.id, message.mediaHandle)
      : undefined;
    const projection = projectInbound(message, imagePath ? { imagePath } : {});
    const conversation = this.inboundConversation(projection.conversation);
    await this.publishAccepted('message.receive', {
      event: message,
      conversation,
      message: { conversation, id: message.id },
      content: projection.content,
      segments: projection.segments,
      sender: { id: projection.senderId },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({ kind: message.kind, direction: message.direction }),
    });
  }

  async #downloadImage(messageId: string, handle: string): Promise<string | undefined> {
    const client = this.#client;
    if (!client) return undefined;
    const dir = path.join(this.#options.config.dataDir, 'media', 'inbound');
    const name = createHash('sha256').update(messageId).digest('hex').slice(0, 32);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const result = await client.downloadImageToFile(handle, path.join(dir, `${name}.jpg`), {
        operationId: `zhin-image-${name}`,
        ...(this.#runAbort ? { signal: this.#runAbort.signal } : {}),
      });
      return result.file;
    } catch (error) {
      this.#logger.warn(formatCompact({ op: 'image_download', ok: false, error: describe(error) }));
      return undefined;
    }
  }

  async #sweepInboundMedia(): Promise<void> {
    const dir = path.join(this.#options.config.dataDir, 'media', 'inbound');
    const now = Date.now();
    const entries = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(entries.map(async (entry) => {
      const file = path.join(dir, entry);
      const info = await stat(file).catch(() => undefined);
      if (info?.isFile() && now - info.mtimeMs > INBOUND_MEDIA_TTL_MS) await rm(file, { force: true });
    }));
  }

  // -------------------------------------------------------------------------
  // Outbound
  // -------------------------------------------------------------------------

  #online(): IpadClient {
    const client = this.#client;
    if (!client || this.#stopping || this.#state === 'idle' || this.#state === 'connecting') {
      throw new EndpointDeliveryError('not_online', 'ipad-wechat account is not online', 'not_sent');
    }
    return client;
  }

  protected async sendPayload({ conversation, payload, signal }: EndpointSendRequest): Promise<EndpointSendResult> {
    const client = this.#online();
    const target = conversation.id;
    const parts = planOutbound(payload, isGroupId(target));
    if (!parts.length) throw new EndpointDeliveryError('empty', 'ipad-wechat: nothing to send', 'not_sent');
    const operation = createEndpointOperation({ ...(signal ? { signal } : {}) });
    const sent: { messageId: string }[] = [];
    for (const part of parts) {
      try {
        if (part.kind === 'text') {
          sent.push({ messageId: await operation.run(() => this.#sendText(client, target, part.text, part.at)) });
        } else {
          let source: Uint8Array | string;
          try {
            source = await operation.prepare(() => mediaSource(part.media, signal, this.#options.fetchMedia));
          } catch (error) {
            // #1250 第 46 批：URL 被本机抓取策略拒绝 → 改发说明文字，其余部分照常发出。
            if (!isOutboundMediaRefused(error)) throw error;
            sent.push({ messageId: await operation.run(() => this.#sendText(client, target, outboundMediaNotice('image'), [])) });
            continue;
          }
          sent.push({ messageId: await operation.run(() => this.#sendImage(client, target, source, signal)) });
        }
      } catch (error) {
        if (error instanceof EndpointDeliveryError && !sent.length) throw error;
        const disposition = error instanceof EndpointDeliveryError ? error.disposition : 'unknown';
        throw new EndpointDeliveryError('partial', `ipad-wechat: ${describe(error)}`, disposition, { cause: error, parts: sent });
      }
    }
    return sent.length === 1 ? sent[0]!.messageId : { parts: sent };
  }

  async #sendText(client: IpadClient, target: string, text: string, at: readonly string[]): Promise<string> {
    const operationId = `zhin-text-${randomUUID()}`;
    let result;
    try {
      result = await client.sendText(target, text, at.length ? { operationId, at: [...at] } : { operationId });
    } catch (error) {
      // No terminal result: the SDK journal keeps the action; never resend under a new ID.
      throw new EndpointDeliveryError('send_unknown', `ipad-wechat text send outcome unknown: ${describe(error)}`, 'unknown', { cause: error });
    }
    await this.#acknowledge(() => client.acknowledgeAction(operationId));
    if (result.return_code !== 0) {
      throw new EndpointDeliveryError('rejected', `ipad-wechat text rejected (return_code ${result.return_code})`, 'rejected');
    }
    const receipt = result.output.receipt;
    return String(receipt?.new_message_id ?? receipt?.message_id ?? receipt?.client_message_id ?? operationId);
  }

  async #sendImage(client: IpadClient, target: string, source: Uint8Array | string, signal?: AbortSignal): Promise<string> {
    const operationId = `zhin-image-${randomUUID()}`;
    let result;
    try {
      result = await client.sendImage(target, source, { operationId, ...(signal ? { signal } : {}) });
    } catch (error) {
      throw new EndpointDeliveryError('send_unknown', `ipad-wechat image send outcome unknown: ${describe(error)}`, 'unknown', { cause: error });
    }
    await this.#acknowledge(() => client.acknowledgeImageSend(operationId));
    if (result.status !== 'sent') throw new EndpointDeliveryError('rejected', 'ipad-wechat image rejected', 'rejected');
    const receipt = result.result.output.receipt;
    return String(receipt?.new_message_id ?? receipt?.message_id ?? operationId);
  }

  async #acknowledge(acknowledge: () => Promise<void>): Promise<void> {
    try { await acknowledge(); }
    catch (error) { this.#logger.warn(formatCompact({ op: 'acknowledge', ok: false, error: describe(error) })); }
  }

  // -------------------------------------------------------------------------
  // Directory
  // -------------------------------------------------------------------------

  /** Whole contact directory, cached for 10 minutes (the SDK scan is long and rate limited). */
  contactDirectory(): Promise<ContactDirectoryResult> {
    const client = this.#online();
    const cached = this.#directory;
    if (cached && Date.now() - cached.at < DIRECTORY_CACHE_MS) return cached.result;
    const result = client.getContactDirectory({ fresh: true })
      // A previous scan is still pending or unknown: continue it instead of starting another.
      .catch(() => client.getContactDirectory());
    this.#directory = { at: Date.now(), result };
    result.catch(() => { if (this.#directory?.result === result) this.#directory = undefined; });
    return result;
  }

  async groupMembers(groupId: string): Promise<readonly unknown[]> {
    const result = await this.#online().getGroupMembers(groupId);
    if (result.return_code !== 0 || !result.data) {
      throw new Error(`ipad-wechat group member query failed (return_code ${result.return_code})`);
    }
    return Object.freeze((result.data.members ?? []).filter(member => member.id).map(member => Object.freeze({
      user_id: member.id!,
      nickname: member.nickname ?? member.id!,
      card: member.displayName ?? '',
      ...(member.inviter ? { inviter: member.inviter } : {}),
    })));
  }
}

function loginFailureMessage(status: string, verificationConfigured = false): string {
  switch (status) {
    case 'verification_required':
      return verificationConfigured
        ? '微信要求验证这台新设备，但设备验证没有完成（超时或页面被关闭），重新登录后再试'
        : '微信要求验证这台新设备：在账号设置里配置「设备验证页」（HTTPS 证书和手机能访问的地址）后重新登录，见适配器文档';
    case 'risk': return '微信风控拦截了这次登录，换个时间或网络再试';
    case 'expired': return '二维码已过期，点「刷新二维码」或重新启动账号会生成新的二维码';
    case 'timeout': return '等待扫码超时，点「刷新二维码」或重新启动账号会生成新的二维码';
    case 'rejected': case 'qr_rejected': return '微信拒绝了这次扫码登录，重新启动账号会生成新的二维码';
    case 'trust_rejected': return '微信拒绝了这台设备的登录请求，稍后重新启动账号再试';
    case 'init_rejected': return '登录成功但初始化同步被微信拒绝，稍后重新启动账号再试';
    default: return `微信登录没有完成（${status}），重新启动账号再试`;
  }
}

/**
 * Canonical MediaRef → an SDK image source (bytes or `base64://…`). The SDK uploads image bytes to the
 * WeChat CDN from this host, so a URL is never handed to it: it is downloaded here through core
 * `fetchOutboundMedia` (public HTTPS only, pinned DNS, every redirect checked; #1250 第 46 批).
 */
export async function mediaSource(
  media: MediaRef,
  signal?: AbortSignal,
  fetchMedia: OutboundMediaFetcher = fetchOutboundMedia,
): Promise<Uint8Array | string> {
  switch (media.kind) {
    case 'base64': {
      const value = media.value.replace(/^data:[^,]*;base64,/u, '').replace(/^base64:\/\//u, '');
      return `base64://${value}`;
    }
    case 'url': {
      const { bytes } = await fetchMedia(media.value, { ...(signal ? { signal } : {}), source: 'ipad-wechat' });
      return new Uint8Array(bytes);
    }
    case 'path':
    case 'file':
      return new Uint8Array(await readFile(media.value.replace(/^file:\/\//u, ''), signal ? { signal } : {}));
  }
}

function createIpadWechatManagement(requireClient: () => IpadWechatClient): EndpointManagement {
  return Object.freeze<EndpointManagement>({
    async listFriends(request: EndpointManagementRequest = {}): Promise<readonly EndpointFriend[]> {
      return createEndpointOperation(request).run(async () => {
        const directory = await requireClient().contactDirectory();
        return directory.items.filter(item => !isGroupId(item.id) && !item.officialAccount).map(item => ({
          user_id: item.id, nickname: item.name ?? item.displayName, remark: item.remark ?? '',
        }));
      });
    },
    async listGroups(request: EndpointManagementRequest = {}): Promise<readonly EndpointGroup[]> {
      return createEndpointOperation(request).run(async () => {
        const directory = await requireClient().contactDirectory();
        return directory.items.filter(item => isGroupId(item.id)).map(item => ({ group_id: item.id, name: item.displayName }));
      });
    },
    async listGroupMembers(request: EndpointGroupRequest): Promise<readonly unknown[]> {
      return createEndpointOperation(request).run(() => requireClient().groupMembers(request.groupId));
    },
  });
}

import { AdapterManagementError } from '../adapter-types.js';
import type { EndpointConnectionIssue, EndpointTransportState } from '../endpoint-contract.js';

/**
 * Account health behind a OneBot-family connection.
 *
 * The WebSocket to NapCat or another OneBot implementation stays open when the platform kicks the
 * account offline, and a rejected `access_token` only shows up as a closed socket. This keeps the
 * evidence the protocol gives (heartbeat `status.online`, `bot_offline`, `get_status`, refused
 * credentials) and turns it into the transport state and issue of the Endpoint.
 */
export interface OneBotConnectionHealthOptions {
  /** Name of the peer in operator texts, e.g. `NapCat`. */
  readonly peer: string;
  /** Read-only status query (`get_status`), used after connecting and while the account is offline. */
  readonly query?: () => Promise<unknown>;
  /** The peer's events name the logged-in account (`self_id`); called when it is first seen or changes. */
  readonly onAccount?: (userId: string) => void;
  readonly log: (level: 'info' | 'warn', fields: Readonly<Record<string, string | number | boolean>>) => void;
  readonly now?: () => number;
}

/** Why an inbound peer was refused. */
export type OneBotPeerRefusal = 'token_mismatch' | 'token_missing' | 'token_unset';

export interface OneBotConnectionHealth {
  /** Current problem; read only while the Endpoint is not `open`. */
  readonly issue: EndpointConnectionIssue | undefined;
  /** Transport state for operators: a connection that cannot serve the account reads as `closed`. */
  transportState(connection: EndpointTransportState): EndpointTransportState;
  /** A connection was established (credentials may still be refused by the peer). */
  connected(): void;
  /** The connection ended, or the Endpoint stopped. */
  disconnected(): void;
  /** Reads one raw frame. `true`: a protocol refusal that is not an event and must not be dispatched. */
  observe(frame: unknown): boolean;
  /** An inbound peer failed the credential check. */
  refused(reason: OneBotPeerRefusal): void;
}

/** Repeated refusals (a peer reconnects every few seconds) log once per this interval. */
const REFUSAL_LOG_INTERVAL_MS = 5 * 60_000;
/** First query after a connection, once the peer had time to send its own lifecycle and heartbeat events. */
const CONNECT_CHECK_MS = 3_000;
/** Re-query interval while the account is offline, for peers that report no recovery. */
const OFFLINE_RECHECK_MS = 30_000;
/** OneBot 11 authentication retcodes: missing (1401) and wrong (1403) `access_token`. */
const REFUSED_RETCODES: ReadonlySet<unknown> = new Set([1401, 1403]);

/** A peer's answer to a wrong or missing `access_token` (sent right after accepting the socket). */
export function isOneBotTokenRefusal(frame: unknown): boolean {
  if (!frame || typeof frame !== 'object') return false;
  const { post_type, status, retcode } = frame as Readonly<Record<string, unknown>>;
  return post_type === undefined && status === 'failed' && REFUSED_RETCODES.has(retcode);
}

const refusedText = (peer: string) => `${peer} 拒绝了连接：access_token 不对，请填和 ${peer} 里一样的 token`;

/**
 * Identity probe failure as an operator error: the peer refused the token (answered so, or answered
 * the upgrade or the HTTP call with 401 / 403). Anything else is returned unchanged.
 */
export function oneBotProbeError(peer: string, error: unknown, refused: boolean): unknown {
  const status = error instanceof Error && /^(?:Unexpected server response:|\S+ HTTP) 40[13]\b/u.test(error.message);
  if (!refused && !status) return error;
  return new AdapterManagementError('unavailable', 'OneBot peer refused the access token', { cause: error, operatorMessage: refusedText(peer) });
}

/** Classifies a peer that failed the check, from what it presented. Never returns the token. */
export function oneBotPeerRefusal(
  accessToken: string | undefined,
  request: { readonly headers: Headers; readonly url: URL | string },
): OneBotPeerRefusal {
  if (!accessToken) return 'token_unset';
  if (request.headers.get('authorization')) return 'token_mismatch';
  try {
    const url = typeof request.url === 'string' ? new URL(request.url, 'http://localhost') : request.url;
    return url.searchParams.get('access_token') ? 'token_mismatch' : 'token_missing';
  } catch {
    return 'token_missing';
  }
}

export function createOneBotConnectionHealth(options: OneBotConnectionHealthOptions): OneBotConnectionHealth {
  const { peer, query, log, onAccount } = options;
  const now = options.now ?? Date.now;
  let live = false;
  /** Invalidates queries of an earlier connection. */
  let epoch = 0;
  let offline: EndpointConnectionIssue | undefined;
  let refusal: EndpointConnectionIssue | undefined;
  let lastRefusalLog: { readonly code: string; readonly at: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerDueAt = 0;
  /** Offline when the last connection ended: assumed until the new one gives evidence. */
  let offlineBefore: EndpointConnectionIssue | undefined;
  let assumed = false;
  let account: string | undefined;

  const clearTimer = () => { clearTimeout(timer); timer = undefined; };
  const schedule = (delayMs: number) => {
    if (!query || !live) return;
    clearTimer();
    timerDueAt = now() + delayMs;
    timer = setTimeout(() => { timer = undefined; void check(); }, delayMs);
    timer.unref?.();
  };
  const setOnline = (online: boolean, detail?: string) => {
    assumed = false;
    if (online) {
      if (!offline) return;
      offline = undefined;
      clearTimer();
      log('info', { op: 'account_online', ok: true });
      return;
    }
    if (offline) return;
    offline = Object.freeze({
      code: 'account_offline', category: 'unknown', at: now(),
      message: `QQ 已掉线，请打开 ${peer} 重新登录这个账号`,
    });
    log('warn', { op: 'account_offline', ok: false, ...(detail ? { reason: detail } : {}) });
    schedule(OFFLINE_RECHECK_MS);
  };
  const check = async () => {
    if (!query || !live) return;
    const asked = epoch;
    let online: boolean | undefined;
    let answered = false;
    try { online = readOnline(await query()); answered = true; } catch { /* no evidence either way */ }
    if (asked !== epoch || !live) return;
    if (answered) refusal = undefined;
    if (online !== undefined) setOnline(online);
    // Nobody confirms the state of the earlier connection: do not hold it against this one.
    else if (assumed) setOnline(true);
    if (offline) schedule(OFFLINE_RECHECK_MS);
  };
  const refuse = (code: string, category: EndpointConnectionIssue['category'], message: string) => {
    if (refusal?.code !== code) refusal = Object.freeze({ code, category, message, at: now() });
    logRefusal(code);
  };
  const logRefusal = (code: string) => {
    const at = now();
    if (lastRefusalLog?.code === code && at - lastRefusalLog.at < REFUSAL_LOG_INTERVAL_MS) return;
    lastRefusalLog = { code, at };
    log('warn', { op: 'connection_refused', ok: false, reason: code });
  };

  return Object.freeze({
    get issue() { return refusal ?? offline; },
    transportState(connection: EndpointTransportState) {
      if (connection === 'open') return offline || refusal ? 'closed' : 'open';
      // A peer that refuses the token accepts and drops every attempt; report one steady state
      // instead of flapping with the reconnect loop.
      if (refusal?.code === 'peer_refused_token' && (connection === 'reconnecting' || connection === 'connecting')) return 'closed';
      return connection;
    },
    connected() {
      epoch += 1;
      live = true;
      offline = query ? offlineBefore : undefined;
      assumed = offline !== undefined;
      offlineBefore = undefined;
      // An inbound peer that got here passed the check; a peer's own refusal follows the handshake,
      // so it stays until a frame proves otherwise.
      if (refusal?.code !== 'peer_refused_token') refusal = undefined;
      schedule(CONNECT_CHECK_MS);
    },
    disconnected() {
      epoch += 1;
      live = false;
      offlineBefore = offline ?? offlineBefore;
      offline = undefined;
      clearTimer();
    },
    observe(frame: unknown): boolean {
      if (!frame || typeof frame !== 'object') return false;
      const event = frame as Readonly<Record<string, unknown>>;
      if (event.post_type === undefined) {
        if (!isOneBotTokenRefusal(event)) return false;
        refuse('peer_refused_token', 'auth', refusedText(peer));
        return true;
      }
      refusal = undefined;
      const self = readAccount(event.self_id);
      if (self !== undefined && self !== account) { account = self; onAccount?.(self); }
      if (event.post_type === 'meta_event') {
        const online = readOnline(event.status);
        if (online !== undefined) setOnline(online);
      } else if (event.post_type === 'notice') {
        if (event.notice_type === 'bot_offline') setOnline(false, readDetail(event));
        else if (event.notice_type === 'bot_online') setOnline(true);
      } else if (event.post_type === 'message' && offline) {
        // A late message can still be in flight right after a kick: ask when the peer can be asked.
        // A busy chat must not keep pushing that question back.
        if (!query) setOnline(true);
        else if (!timer || timerDueAt - now() > CONNECT_CHECK_MS) schedule(CONNECT_CHECK_MS);
      }
      return false;
    },
    refused(reason: OneBotPeerRefusal) {
      // A stray peer does not speak for an account that is connected.
      if (live) { logRefusal(reason); return; }
      if (reason === 'token_unset') {
        refuse(reason, 'config', `拒绝了 ${peer} 的连接：没有设置 access_token 时只接受本机连接，请在两边填上同一个 access_token`);
      } else if (reason === 'token_missing') {
        refuse(reason, 'auth', `拒绝了 ${peer} 的连接：对方没有带 access_token，请把这里的 access_token 填到 ${peer} 里`);
      } else {
        refuse(reason, 'auth', `拒绝了 ${peer} 的连接：对方的 access_token 和这里填的不一样`);
      }
    },
  });
}

function readAccount(value: unknown): string | undefined {
  const id = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  return /^[1-9]\d*$/u.test(id) ? id : undefined;
}

function readOnline(status: unknown): boolean | undefined {
  const online = status && typeof status === 'object' ? (status as { online?: unknown }).online : undefined;
  return typeof online === 'boolean' ? online : undefined;
}

/** Platform wording of a kick (`tag` / `message`), for the log only. */
function readDetail(event: Readonly<Record<string, unknown>>): string | undefined {
  const parts = [event.tag, event.message].filter((part): part is string => typeof part === 'string' && part.trim() !== '');
  return parts.length ? parts.join(' ').replace(/\s+/gu, ' ').slice(0, 120) : undefined;
}

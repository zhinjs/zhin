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
  const { peer, query, log } = options;
  const now = options.now ?? Date.now;
  let live = false;
  /** Invalidates queries of an earlier connection. */
  let epoch = 0;
  let offline: EndpointConnectionIssue | undefined;
  let refusal: EndpointConnectionIssue | undefined;
  let lastRefusalLog: { readonly code: string; readonly at: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => { clearTimeout(timer); timer = undefined; };
  const schedule = (delayMs: number) => {
    if (!query || !live) return;
    clearTimer();
    timer = setTimeout(() => { timer = undefined; void check(); }, delayMs);
    timer.unref?.();
  };
  const setOnline = (online: boolean, detail?: string) => {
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
      offline = undefined;
      // An inbound peer that got here passed the check; a peer's own refusal follows the handshake,
      // so it stays until a frame proves otherwise.
      if (refusal?.code !== 'peer_refused_token') refusal = undefined;
      schedule(CONNECT_CHECK_MS);
    },
    disconnected() {
      epoch += 1;
      live = false;
      offline = undefined;
      clearTimer();
    },
    observe(frame: unknown): boolean {
      if (!frame || typeof frame !== 'object') return false;
      const event = frame as Readonly<Record<string, unknown>>;
      if (event.post_type === undefined) {
        if (event.status !== 'failed' || !REFUSED_RETCODES.has(event.retcode)) return false;
        refuse('peer_refused_token', 'auth', `${peer} 拒绝了连接：access_token 不对，请填和 ${peer} 里一样的 token`);
        return true;
      }
      refusal = undefined;
      if (event.post_type === 'meta_event') {
        const online = readOnline(event.status);
        if (online !== undefined) setOnline(online);
      } else if (event.post_type === 'notice') {
        if (event.notice_type === 'bot_offline') setOnline(false, readDetail(event));
        else if (event.notice_type === 'bot_online') setOnline(true);
      } else if (event.post_type === 'message' && offline) {
        // A late message can still be in flight right after a kick: ask when the peer can be asked.
        if (query) schedule(CONNECT_CHECK_MS); else setOnline(true);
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

function readOnline(status: unknown): boolean | undefined {
  const online = status && typeof status === 'object' ? (status as { online?: unknown }).online : undefined;
  return typeof online === 'boolean' ? online : undefined;
}

/** Platform wording of a kick (`tag` / `message`), for the log only. */
function readDetail(event: Readonly<Record<string, unknown>>): string | undefined {
  const parts = [event.tag, event.message].filter((part): part is string => typeof part === 'string' && part.trim() !== '');
  return parts.length ? parts.join(' ').replace(/\s+/gu, ' ').slice(0, 120) : undefined;
}

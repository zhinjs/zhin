import { apiFetch, handleUnauthorized, resolveApiUrl } from '@zhin.js/client';

/** Same storage keys as `@zhin.js/client` remoteApi. */

export function getSandboxApiBase(): string {
  if (typeof localStorage === 'undefined') {
    return typeof window !== 'undefined' ? window.location.origin : '';
  }
  const stored = localStorage.getItem('zhin_api_base')?.trim();
  if (stored) return stored.replace(/\/+$/u, '');
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

export function getSandboxBearerToken(): string {
  if (typeof window !== 'undefined') {
    const runtime = (window as unknown as { __ZHIN_API_TOKEN?: string }).__ZHIN_API_TOKEN?.trim();
    if (runtime) return runtime;
  }
  if (typeof localStorage === 'undefined') return '';
  return (
    localStorage.getItem('zhin_api_token')?.trim()
    || localStorage.getItem('HTTP_TOKEN')?.trim()
    || localStorage.getItem('zhin_http_token')?.trim()
    || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('zhin_api_token')?.trim() : '')
    || ''
  );
}

export function getSandboxAuthHeaders(): Record<string, string> {
  const token = getSandboxBearerToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface SandboxRequestContext {
  readonly apiBase: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** Capture once for a request owner; credentials stay in its closure, never UI state or storage. */
export function captureSandboxRequestContext(): SandboxRequestContext {
  return Object.freeze({ apiBase: getSandboxApiBase(), headers: Object.freeze(getSandboxAuthHeaders()) });
}

/**
 * Resolves an API path against an explicit `apiBase` (preserving any reverse-proxy base path prefix)
 * or falls back to `@zhin.js/client`'s `resolveApiUrl()`.
 */
export function resolveSandboxApiUrl(path: string, apiBase?: string): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (apiBase !== undefined) {
    const trimmed = apiBase.replace(/\/+$/u, '');
    const base = trimmed || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    return new URL(`${base}${normalizedPath}`);
  }
  const resolved = resolveApiUrl(normalizedPath);
  if (/^https?:\/\//iu.test(resolved)) return new URL(resolved);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  return new URL(`${origin}${resolved.startsWith('/') ? resolved : `/${resolved}`}`);
}

function bearerTokenFromHeaders(headers: Readonly<Record<string, string>>): string | null {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'authorization') {
      const match = /^Bearer\s+(.+)$/iu.exec(value.trim());
      return match?.[1]?.trim() || null;
    }
  }
  return null;
}

/**
 * Routes Sandbox HTTP calls through `@zhin.js/client`'s `apiFetch` (or pinned `SandboxRequestContext`
 * headers with matching `handleUnauthorized` 401 handling so a stale host cannot leak a newer token).
 */
export async function sandboxApiFetch(
  url: string | URL,
  init?: RequestInit,
  context?: SandboxRequestContext,
): Promise<Response> {
  if (context) {
    const headers = init?.headers
      ? { ...context.headers, ...Object.fromEntries(new Headers(init.headers).entries()) }
      : context.headers;
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401) {
      handleUnauthorized({ apiBase: context.apiBase, token: bearerTokenFromHeaders(context.headers) });
    }
    return res;
  }
  const headers = new Headers(init?.headers);
  if (!headers.has('Authorization')) {
    const auth = getSandboxAuthHeaders();
    if (auth.Authorization) headers.set('Authorization', auth.Authorization);
  }
  return apiFetch(url, { ...init, headers });
}

/** The path one Sandbox account on a Host serves (the earliest still running); every account also serves `/sandbox/<id>`. */
export const SANDBOX_DEFAULT_WS_PATH = '/sandbox';

/**
 * Per-viewer choice of the Sandbox account (its WebSocket path), one per Host (`apiBase`): a
 * convenience, never authoritative. The full key is `zhin_sandbox_ws_path:<apiBase>`.
 */
export const SANDBOX_WS_PATH_STORAGE_KEY = 'zhin_sandbox_ws_path';

/** Storage key of the account choice for one Host. */
export function sandboxWsPathStorageKey(apiBase: string): string {
  return `${SANDBOX_WS_PATH_STORAGE_KEY}:${apiBase.replace(/\/+$/u, '')}`;
}

/**
 * One path segment: unreserved characters and well-formed `%XX` escapes only. No `\` (the URL
 * parser treats it as `/`), no `.` / `..` segment and no `%2e` (either case), so a segment can never
 * climb out of `/sandbox/` (#1250 b116 M2: `/sandbox/..\terminal` resolved to `/terminal`).
 */
const SANDBOX_WS_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+$/u;

/** `/sandbox` or one account's `/sandbox/<id>`: nothing else is ever connected to. */
export function isSandboxWsPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === SANDBOX_DEFAULT_WS_PATH) return true;
  const prefix = `${SANDBOX_DEFAULT_WS_PATH}/`;
  if (!value.startsWith(prefix)) return false;
  const segment = value.slice(prefix.length);
  return SANDBOX_WS_SEGMENT.test(segment) && segment !== '.' && segment !== '..' && !/%2e/iu.test(segment);
}

/**
 * Sockets to the chosen account path that close before `ready`, in a row, before the page asks
 * `/sandbox` whether that account still exists (#1250 b116 M1).
 */
export const SANDBOX_PATH_PROBE_AFTER_FAILURES = 3;

/** One Sandbox account on the connected Host (`ready.endpoints`, #1250). */
export interface SandboxEndpointOption {
  readonly id: string;
  readonly path: string;
  readonly default: boolean;
}

/** The accounts a `ready` frame lists; an older Host lists none. */
export function sandboxEndpointOptions(value: unknown): readonly SandboxEndpointOption[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(value.flatMap((item) => {
    const entry = item as { id?: unknown; path?: unknown; default?: unknown } | null;
    return entry && typeof entry.id === 'string' && entry.id && isSandboxWsPath(entry.path)
      ? [Object.freeze({ id: entry.id, path: entry.path, default: entry.default === true })] : [];
  }));
}

/** The account path this viewer chose on Host `apiBase`, if any (storage may be unavailable). */
export function readSandboxWsPath(apiBase: string): string | undefined {
  try {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(sandboxWsPathStorageKey(apiBase));
    return isSandboxWsPath(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

/** Remembers (or with `undefined` forgets) the chosen account path on Host `apiBase`. */
export function writeSandboxWsPath(apiBase: string, path: string | undefined): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = sandboxWsPathStorageKey(apiBase);
    if (path && isSandboxWsPath(path)) localStorage.setItem(key, path);
    else if (typeof localStorage.removeItem === 'function') localStorage.removeItem(key);
    else localStorage.setItem(key, '');
  } catch { /* silent-ok: the choice is a per-viewer convenience */ }
}

/**
 * Browser WebSocket cannot set Authorization reliably; pass token in query when needed.
 * Uses stored Console API base so Remote Console (different origin) still hits the bot Host.
 * `path` must be a Sandbox path ({@link isSandboxWsPath}) that the URL parser keeps as is; anything
 * else connects to {@link SANDBOX_DEFAULT_WS_PATH}.
 */
export function buildSandboxWebSocketUrl(base?: string, path: string = SANDBOX_DEFAULT_WS_PATH): string {
  const apiBase = (base ?? getSandboxApiBase()).replace(/\/+$/u, '');
  const origin = apiBase || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
  const baseUrl = new URL(`${origin}/`);
  const basePrefix = baseUrl.pathname.replace(/\/+$/u, '');
  const safePath = isSandboxWsPath(path) ? path : SANDBOX_DEFAULT_WS_PATH;
  const expectedPath = `${basePrefix}${safePath}`;
  const defaultPath = `${basePrefix}${SANDBOX_DEFAULT_WS_PATH}`;
  let wsUrl = new URL(expectedPath, baseUrl.origin);
  const resolved = wsUrl.pathname;
  if (
    wsUrl.origin !== baseUrl.origin
    || resolved !== expectedPath
    || (resolved !== defaultPath && !resolved.startsWith(`${defaultPath}/`))
  ) {
    wsUrl = new URL(defaultPath, baseUrl.origin);
  }
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getSandboxBearerToken();
  if (token) wsUrl.searchParams.set('token', token);
  return wsUrl.href;
}

/** The Console permission `/sandbox` needs (`CONSOLE_WS_PERMISSIONS` of `@zhin.js/console`), held globally. */
export const SANDBOX_SEND_PERMISSION = 'endpoint.operate';

/** Who the Host says may look but not send. `unknown`: the Host refused execution without naming the identity. */
export type SandboxSendDenial =
  | { readonly kind: 'user' | 'api-token'; readonly name?: string }
  | { readonly kind: 'unknown' };

export type SandboxSendAccess =
  | { readonly status: 'allowed' }
  | { readonly status: 'denied'; readonly denial: SandboxSendDenial }
  /** Not told (old Host, signed out, setup, network error): never a reason to stop connecting. */
  | { readonly status: 'unknown' };

const SANDBOX_ACCESS_TIMEOUT_MS = 8_000;

/**
 * Why `/sandbox` refuses this identity, from `GET /api/auth/me`: a browser cannot tell a refused upgrade
 * from a network failure. It only explains the Host's decision and never grants anything; the
 * reported `permissions` are the global ones, which is what the Host checks for the socket.
 */
export async function readSandboxSendAccess(context: SandboxRequestContext): Promise<SandboxSendAccess> {
  try {
    const response = await fetch(resolveSandboxApiUrl('/api/auth/me', context.apiBase), {
      headers: context.headers, cache: 'no-store', signal: AbortSignal.timeout(SANDBOX_ACCESS_TIMEOUT_MS),
    });
    if (!response.ok) return { status: 'unknown' };
    const body = await response.json() as { data?: {
      kind?: unknown; permissions?: unknown; user?: { username?: unknown; displayName?: unknown };
    } } | null;
    const me = body?.data;
    if (!me || (me.kind !== 'user' && me.kind !== 'api-token') || !Array.isArray(me.permissions)) return { status: 'unknown' };
    if (me.permissions.includes(SANDBOX_SEND_PERMISSION)) return { status: 'allowed' };
    const name = [me.user?.displayName, me.user?.username].find((value) => typeof value === 'string' && value.trim()) as string | undefined;
    return { status: 'denied', denial: { kind: me.kind, ...(name ? { name: name.trim() } : {}) } };
  } catch {
    return { status: 'unknown' };
  }
}

export const SANDBOX_SCOPED_PROTOCOL = 'scoped-conversations-v1';

/** A successful send means queued on this socket, never accepted by the Agent or an approval policy. */
export function submitSandboxFrame(
  socket: Pick<WebSocket, 'readyState' | 'send'> | null,
  frame: Readonly<Record<string, unknown>>,
): boolean {
  if (!socket || socket.readyState !== 1) return false;
  try {
    socket.send(JSON.stringify(frame));
    return true;
  } catch {
    return false;
  }
}

/** UUID v4 using Web Crypto, including ordinary HTTP LAN pages without randomUUID(). */
export function createSandboxMessageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

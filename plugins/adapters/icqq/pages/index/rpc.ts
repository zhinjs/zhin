import { icqqSourceText, type IcqqText } from './i18n.js';
import type { IcqqConfigDriftEntry, IcqqConfigDriftView } from './types.js';

export class PluginRpcError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'PluginRpcError';
  }
}

export const LOGIN_CAPTCHA_MESSAGE_TYPE = 'zhin.login-assist.captcha' as const;
export const DEFAULT_CAPTCHA_HELPER_URL = 'https://zhin.js.org/login-assist/tcaptcha.html';

const TOKEN_KEY = 'zhin_api_token';
const API_BASE_KEY = 'zhin_api_base';
const CAPTCHA_NONCE_PATTERN = /^[A-Za-z0-9._~-]{8,128}$/u;

export interface AuthRequestSnapshot {
  readonly apiBase: string;
  readonly token: string | null;
}

export function getApiBase(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(API_BASE_KEY)?.trim();
      if (stored) return stored.endsWith('/') ? stored.slice(0, -1) : stored;
    }
  } catch {
    // storage unavailable
  }
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return window.location.origin;
  }
  return '';
}

function getRuntimeToken(): string | null {
  if (typeof window === 'undefined') return null;
  const runtime = (window as unknown as { __ZHIN_API_TOKEN?: string }).__ZHIN_API_TOKEN?.trim();
  return runtime || null;
}

function clearRuntimeToken(): void {
  if (typeof window === 'undefined') return;
  delete (window as unknown as { __ZHIN_API_TOKEN?: string }).__ZHIN_API_TOKEN;
}

export function getToken(): string | null {
  const runtime = getRuntimeToken();
  if (runtime) return runtime;
  try {
    if (typeof localStorage !== 'undefined') {
      const local = localStorage.getItem(TOKEN_KEY)?.trim();
      if (local) return local;
    }
  } catch {
    // storage unavailable
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      const session = sessionStorage.getItem(TOKEN_KEY)?.trim();
      if (session) return session;
    }
  } catch {
    // storage unavailable
  }
  return null;
}

export function handleUnauthorized(request?: AuthRequestSnapshot): boolean {
  if (request && (getApiBase() !== request.apiBase || getToken() !== request.token)) return false;
  clearRuntimeToken();
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('zhin:auth-required'));
  }
  return true;
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = getToken();
  const base = getApiBase();
  const headers = new Headers(init?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const res = await fetch(`${base}${cleanPath}`, { ...init, headers });
  if (res.status === 401) {
    handleUnauthorized({ apiBase: base, token });
  }
  return res;
}

async function parseRpcResponse<T>(res: Response): Promise<T> {
  const text = await res.text().catch(() => '');
  let body: { success?: boolean; data?: T; error?: string; code?: string } | null = null;
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as { success?: boolean; data?: T; error?: string; code?: string };
      }
    } catch {
      body = null;
    }
  }
  if (!res.ok || !body || !body.success) {
    const trimmed = text.trim();
    const fallbackText = !body && trimmed && !trimmed.startsWith('<') ? trimmed.slice(0, 200) : '';
    const message = (typeof body?.error === 'string' && body.error)
      || (res.status === 401 ? '登录凭证已失效，请重新登录' : '')
      || fallbackText
      || `HTTP ${res.status}`;
    const code = (typeof body?.code === 'string' && body.code)
      || (res.status === 401
        ? 'unauthorized'
        : res.status === 403
          ? 'forbidden'
          : res.ok && !body
            ? 'invalid_response'
            : 'failed');
    throw new PluginRpcError(message, code, res.status);
  }
  return body.data as T;
}

export async function consoleRpc<T>(
  type: string,
  data: Readonly<Record<string, unknown>> = {},
): Promise<T> {
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, requestId: Date.now(), ...data }),
  });
  return parseRpcResponse<T>(res);
}

export async function pluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: `plugin.${pluginId}.${method}`,
      requestId: Date.now(),
      ...(data === undefined ? {} : { data }),
    }),
  });
  return parseRpcResponse<T>(res);
}

export async function resolveIcqqPluginId(): Promise<string> {
  if (typeof document !== 'undefined') {
    const el = document.querySelector('[data-zhin-plugin-id]');
    const attr = el?.getAttribute?.('data-zhin-plugin-id')?.trim();
    if (attr) return attr;
  }
  const g = globalThis as Record<string, unknown>;
  if (typeof g.__ZHIN_ACTIVE_PLUGIN_ID__ === 'string' && g.__ZHIN_ACTIVE_PLUGIN_ID__.trim()) {
    return g.__ZHIN_ACTIVE_PLUGIN_ID__.trim();
  }
  try {
    const response = await apiFetch('/console/api/pages');
    if (response.ok) {
      const body = (await response.json()) as {
        pages?: readonly { owner?: string; localName?: string; source?: string }[];
      };
      const match = (body.pages ?? []).find(
        (page) =>
          page.localName === 'index'
          && typeof page.owner === 'string'
          && typeof page.source === 'string'
          && /(?:adapters[\\/]icqq[\\/]pages|adapter-icqq[\\/]pages)/u.test(page.source),
      );
      if (match?.owner) return match.owner;
    }
  } catch {
    // fallback below
  }
  return 'root/icqq';
}

export function extractSliderTicket(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof parsed.ticket === 'string' && parsed.ticket.trim()) return parsed.ticket.trim();
      if (parsed.data && typeof parsed.data === 'object') {
        const inner = (parsed.data as Record<string, unknown>).ticket;
        if (typeof inner === 'string' && inner.trim()) return inner.trim();
      }
    } catch {
      // fall through
    }
  }
  const urlMatch = /[?&]ticket=([^&#\s]+)/iu.exec(trimmed);
  if (urlMatch?.[1]) {
    try {
      return decodeURIComponent(urlMatch[1]);
    } catch {
      return urlMatch[1];
    }
  }
  return trimmed;
}

export function describeError(error: unknown, fallbackContext: string, t: IcqqText = icqqSourceText): string {
  if (error instanceof PluginRpcError) {
    if (error.code === 'forbidden') return t('{0}：权限不足，请联系管理员或切换高权限令牌', fallbackContext);
    if (error.code === 'conflict') return t('{0}：{1}', fallbackContext, t(error.message));
    if (error.code === 'unavailable' || error.code === 'timeout') return t('{0}：Host 暂时未响应，请稍后重试', fallbackContext);
    return t('{0}：{1}', fallbackContext, t(error.message));
  }
  if (error instanceof Error && error.message) return t('{0}：{1}', fallbackContext, t(error.message));
  return t('{0}：发生未知错误', fallbackContext);
}

const DRIFT_KINDS: ReadonlySet<IcqqConfigDriftEntry['kind']> = new Set(['config_only', 'snapshot_only', 'changed']);

/** `endpoint-drift` reply: configuration file accounts versus persisted accounts. */
export function normalizeIcqqDrift(rawInput: unknown): IcqqConfigDriftView {
  const rec = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const entries: IcqqConfigDriftEntry[] = [];
  for (const item of Array.isArray(rec.entries) ? rec.entries : []) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const kind = entry.kind as IcqqConfigDriftEntry['kind'];
    if (typeof entry.id !== 'string' || !entry.id || !DRIFT_KINDS.has(kind)) continue;
    // Added in the Console and never in the file: runs as intended, not a difference.
    if (kind === 'snapshot_only' && entry.origin === 'console') continue;
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path !== '')
      : [];
    entries.push({ id: entry.id, kind, ...(fields.length ? { fields } : {}) });
  }
  return {
    ...(typeof rec.configPath === 'string' && rec.configPath ? { configPath: rec.configPath } : {}),
    canImport: rec.canImport === true,
    canWriteback: rec.canWriteback === true,
    entries,
  };
}

export function formatDurationMs(ms: number, t: IcqqText = icqqSourceText): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (days > 0) return t('{0}天 {1}小时', days, hours);
  if (hours > 0) return t('{0}小时 {1}分', hours, mins);
  if (mins > 0) return t('{0}分 {1}秒', mins, totalSec % 60);
  return t('{0}秒', totalSec);
}

export function formatTimestamp(ts: number | undefined): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return String(ts);
  }
}

export function formatCountdownSec(expiresAt: number | undefined, nowMs: number): number | undefined {
  if (!expiresAt || !Number.isFinite(expiresAt)) return undefined;
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
}

export interface LoginCaptchaHelperPayload {
  readonly q: string;
  readonly n: string;
  readonly o: string;
}

export interface BuildCaptchaHelperUrlInput {
  readonly helperUrl?: string;
  readonly query: string;
  readonly nonce: string;
  readonly origin: string;
}

function validHelperUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    if (url.username || url.password) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function validOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin === value.replace(/\/$/u, '') ? url.origin : null;
  } catch {
    return null;
  }
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

export function createCaptchaNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function captchaHelperOrigin(helperUrl: string = DEFAULT_CAPTCHA_HELPER_URL): string | null {
  return validHelperUrl(helperUrl)?.origin ?? null;
}

export function buildCaptchaHelperUrl(input: BuildCaptchaHelperUrlInput): string {
  const helper = validHelperUrl(input.helperUrl?.trim() || DEFAULT_CAPTCHA_HELPER_URL);
  if (!helper) throw new TypeError('captcha helper URL must be https (http only on localhost)');
  const origin = validOrigin(input.origin);
  if (!origin) throw new TypeError('opener origin is invalid');
  if (typeof input.nonce !== 'string' || !CAPTCHA_NONCE_PATTERN.test(input.nonce)) {
    throw new TypeError('nonce must have at least 8 valid characters');
  }
  const query = typeof input.query === 'string' ? input.query.replace(/^\?/u, '') : '';
  if (!query) throw new TypeError('captcha query is required');
  helper.hash = encodeBase64Url(JSON.stringify({ q: query, n: input.nonce, o: origin } satisfies LoginCaptchaHelperPayload));
  return helper.toString();
}

export function parseCaptchaHelperMessage(
  event: { readonly origin: string; readonly data: unknown },
  expected: { readonly helperOrigin: string; readonly nonce: string },
): { readonly ticket: string; readonly randstr: string } | null {
  if (!event || event.origin !== expected.helperOrigin || !expected.nonce) return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== 'object' || data.type !== LOGIN_CAPTCHA_MESSAGE_TYPE || data.nonce !== expected.nonce) {
    return null;
  }
  const ticket = typeof data.ticket === 'string' ? data.ticket.trim() : '';
  const randstr = typeof data.randstr === 'string' ? data.randstr.trim() : '';
  if (!ticket || /[\s,]/u.test(ticket) || /[\s,]/u.test(randstr) || ticket.length > 4096 || randstr.length > 256) {
    return null;
  }
  return Object.freeze({ ticket, randstr });
}

export function resolveCaptchaHelperUrl(captcha: {
  readonly query: string;
  readonly helperUrl?: string;
  readonly nonce?: string;
  readonly origin?: string;
}): string {
  const origin = captcha.origin
    ?? (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'http://localhost');
  return buildCaptchaHelperUrl({
    ...(captcha.helperUrl ? { helperUrl: captcha.helperUrl } : {}),
    query: captcha.query,
    nonce: captcha.nonce ?? createCaptchaNonce(),
    origin,
  });
}

export function navigateSpa(href: string): void {
  if (typeof window === 'undefined') return;
  if (href.startsWith('http://') || href.startsWith('https://')) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    window.history.pushState(null, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  } catch {
    window.location.assign(href);
  }
}

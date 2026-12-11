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

const TOKEN_KEY = 'zhin_api_token';
const API_BASE_KEY = 'zhin_api_base';

function getApiBase(): string {
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(API_BASE_KEY)?.trim();
    if (stored) return stored.endsWith('/') ? stored.slice(0, -1) : stored;
  }
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

function getToken(): string | null {
  if (typeof window !== 'undefined') {
    const runtime = (window as unknown as { __ZHIN_API_TOKEN?: string }).__ZHIN_API_TOKEN?.trim();
    if (runtime) return runtime;
  }
  if (typeof localStorage !== 'undefined') {
    const local = localStorage.getItem(TOKEN_KEY)?.trim();
    if (local) return local;
  }
  if (typeof sessionStorage !== 'undefined') {
    const session = sessionStorage.getItem(TOKEN_KEY)?.trim();
    if (session) return session;
  }
  return null;
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = getToken();
  const base = getApiBase();
  const headers = new Headers(init?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return fetch(`${base}${cleanPath}`, { ...init, headers });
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
  const body = (await res.json()) as { success?: boolean; data?: T; error?: string; code?: string };
  if (!res.ok || !body.success) {
    throw new PluginRpcError(body.error ?? `HTTP ${res.status}`, body.code ?? 'failed', res.status);
  }
  return body.data as T;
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
  const body = (await res.json()) as { success?: boolean; data?: T; error?: string; code?: string };
  if (!res.ok || !body.success) {
    throw new PluginRpcError(body.error ?? `HTTP ${res.status}`, body.code ?? 'failed', res.status);
  }
  return body.data as T;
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

export function describeError(error: unknown, fallbackContext: string): string {
  if (error instanceof PluginRpcError) {
    if (error.code === 'forbidden') return `${fallbackContext}：权限不足，请联系管理员或切换高权限令牌`;
    if (error.code === 'conflict') return `${fallbackContext}：${error.message}`;
    if (error.code === 'unavailable' || error.code === 'timeout') return `${fallbackContext}：Host 暂时未响应，请稍后重试`;
    return `${fallbackContext}：${error.message}`;
  }
  if (error instanceof Error && error.message) return `${fallbackContext}：${error.message}`;
  return `${fallbackContext}：发生未知错误`;
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${mins}分`;
  if (mins > 0) return `${mins}分 ${totalSec % 60}秒`;
  return `${totalSec}秒`;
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

export function resolveCaptchaHelperUrl(captcha: { readonly query: string; readonly helperUrl?: string }): string {
  const base = captcha.helperUrl?.trim() || '/captcha-helper.html';
  const separator = base.includes('?') ? '&' : '?';
  const q = captcha.query.startsWith('?') ? captcha.query.slice(1) : captcha.query;
  return `${base}${separator}${q}`;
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

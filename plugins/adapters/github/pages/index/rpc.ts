import { resolvePluginId } from '@zhin.js/client';
import type { WorkbenchLocale } from './types.js';

export class ConsoleRpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ConsoleRpcError';
  }
}

function getApiBase(): string {
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem('zhin_api_base')?.trim();
      if (stored) return stored.replace(/\/+$/u, '');
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window === 'undefined') return '';
  const g = window as unknown as { __ZHIN_API_BASE__?: string };
  if (typeof g.__ZHIN_API_BASE__ === 'string') return g.__ZHIN_API_BASE__.replace(/\/+$/u, '');
  return '';
}

function getStoredToken(): string | null {
  if (typeof window !== 'undefined') {
    const runtime = (window as unknown as { __ZHIN_API_TOKEN__?: string }).__ZHIN_API_TOKEN__?.trim();
    if (runtime) return runtime;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const token =
        localStorage.getItem('zhin_api_token') ||
        localStorage.getItem('zhin_console_token') ||
        localStorage.getItem('zhin.console.token');
      if (token?.trim()) return token.trim();
    } catch {
      // ignore storage errors
    }
  }
  if (typeof sessionStorage !== 'undefined') {
    try {
      const session = sessionStorage.getItem('zhin_api_token')?.trim();
      if (session) return session;
    } catch {
      // ignore storage errors
    }
  }
  return null;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type') && init?.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(`${getApiBase()}${path}`, {
    credentials: 'include',
    ...init,
    headers,
  });
  const text = await response.text().catch(() => '');
  let parsed: Record<string, unknown> | undefined;
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
  }
  if (!response.ok || parsed?.success === false) {
    const errObj = parsed?.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : undefined;
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      (typeof parsed?.error === 'string' && parsed.error) ||
      `HTTP ${response.status}`;
    const code = typeof errObj?.code === 'string'
      ? errObj.code
      : typeof parsed?.code === 'string'
        ? parsed.code
        : undefined;
    throw new ConsoleRpcError(message, response.status, code);
  }
  if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'data')) {
    return parsed.data as T;
  }
  if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'result')) {
    return parsed.result as T;
  }
  return (parsed as T) ?? (undefined as T);
}

export async function callConsoleRpc<T>(
  type: string,
  data: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  return apiFetch<T>('/api/console/request', {
    method: 'POST',
    body: JSON.stringify({ type, requestId: Date.now(), ...data }),
    signal,
  });
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  return apiFetch<T>('/api/console/request', {
    method: 'POST',
    body: JSON.stringify({
      type: `plugin.${pluginId}.${method}`,
      requestId: Date.now(),
      ...(input === undefined ? {} : { data: input }),
    }),
    signal,
  });
}

export async function resolveGithubPluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'github';
  try {
    const resolved = await resolvePluginId({ adapter: 'github', fallback: 'github' });
    return resolved || 'github';
  } catch {
    return 'github';
  }
}

export function normalizeWebhookPathClient(raw?: string): string {
  const value = (raw ?? '').trim();
  if (!value) return '/webhooks/github';
  return value.startsWith('/') ? value : `/${value}`;
}

export function buildWebhookCallbackUrl(webhookPath?: string): string {
  const normalized = normalizeWebhookPathClient(webhookPath);
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return normalized;
}

export function generateWebhookSecret(locale: WorkbenchLocale = 'zh-CN'): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error(
      locale === 'en'
        ? 'Secure random generator (crypto.getRandomValues) is unavailable; please enter a webhook secret manually.'
        : '当前环境不支持安全随机数生成器（crypto.getRandomValues 不可用），请手动输入 Webhook Secret。',
    );
  }
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function formatTimestamp(ts: number | null | undefined, locale: WorkbenchLocale): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function formatTimeRemaining(targetMs: number | undefined, locale: WorkbenchLocale): string {
  if (!targetMs || !Number.isFinite(targetMs)) return '—';
  const diffSec = Math.round((targetMs - Date.now()) / 1000);
  if (diffSec <= 0) return locale === 'en' ? 'Expired / Reset' : '已到期 / 可重置';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return locale === 'en' ? `${hrs}h ${mins % 60}m` : `${hrs} 小时 ${mins % 60} 分钟`;
  }
  if (mins > 0) {
    return locale === 'en' ? `${mins}m ${secs}s` : `${mins} 分 ${secs} 秒`;
  }
  return locale === 'en' ? `${secs}s` : `${secs} 秒`;
}

export function describeConsoleError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 github 读写权限。`;
    }
    if (error.code === 'conflict') {
      return locale === 'en'
        ? `${action}: account state changed, please refresh and retry.`
        : `${action}：账号清单或配置已变化，请刷新后再试。`;
    }
    if (error.code === 'commit_unknown') {
      return locale === 'en'
        ? `${action}: commit status unknown, please refresh before retrying.`
        : `${action}：提交结果尚未确认，请先刷新核实，切勿重复提交。`;
    }
    return `${action}：${error.message}`;
  }
  if (error instanceof Error && error.message) {
    return `${action}：${error.message}`;
  }
  return locale === 'en' ? `${action}: unknown error` : `${action}：发生未知错误`;
}

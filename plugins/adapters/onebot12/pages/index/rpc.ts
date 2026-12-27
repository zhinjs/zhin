import { apiFetch, handleUnauthorized, resolvePluginId, getApiBase } from '@zhin.js/client';

export class WorkbenchRpcError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'WorkbenchRpcError';
  }
}

interface ConsoleRpcEnvelope<T> {
  readonly success?: boolean;
  readonly ok?: boolean;
  readonly result?: T;
  readonly data?: T;
  readonly code?: string;
  readonly error?: { readonly code?: string; readonly message?: string } | string;
}

function generateRequestId(): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (const b of bytes) hex += b.toString(16).padStart(2, '0');
    return `ob12-${hex}`;
  }
  return `ob12-${Date.now()}`;
}

async function parseJsonText<T>(res: Response): Promise<T | undefined> {
  const raw = await res.text();
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new WorkbenchRpcError(
      `Invalid JSON response (HTTP ${res.status})`,
      'invalid_response',
      res.status,
    );
  }
}

export async function callConsoleRpc<T>(
  type: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type,
      requestId: generateRequestId(),
      ...params,
    }),
  });

  if (res.status === 401) {
    handleUnauthorized();
    throw new WorkbenchRpcError('Unauthorized', 'unauthorized', 401);
  }

  const parsed = await parseJsonText<ConsoleRpcEnvelope<T> & T>(res);
  if (!res.ok || parsed?.success === false || parsed?.ok === false) {
    const errObj = parsed && typeof parsed.error === 'object' ? parsed.error : undefined;
    const message =
      errObj?.message
      ?? (typeof parsed?.error === 'string' && parsed.error.trim() ? parsed.error : undefined)
      ?? `RPC failed (${res.status})`;
    const code =
      errObj?.code
      ?? (typeof parsed?.code === 'string' && parsed.code.trim() ? parsed.code : undefined)
      ?? (res.status === 403 ? 'forbidden' : res.status === 409 ? 'conflict' : 'rpc_error');
    throw new WorkbenchRpcError(message, code, res.status);
  }

  if (parsed && 'data' in parsed && parsed.data !== undefined) {
    return parsed.data;
  }
  if (parsed && 'result' in parsed && parsed.result !== undefined) {
    return parsed.result;
  }
  return (parsed ?? ({} as T));
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  return callConsoleRpc<T>(`plugin.${pluginId}.${method}`, { data: params });
}

export async function resolveAdapterPluginId(): Promise<string | undefined> {
  return resolvePluginId({ adapter: 'onebot12' });
}

export function generateSecureToken(byteLength = 24): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('crypto.getRandomValues is unavailable');
  }
  const bytes = new Uint8Array(byteLength);
  cryptoObj.getRandomValues(bytes);
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Host start-failure summaries (`@zhin.js/adapter`) in the page's source language. */
const FAILURE_TEXT: Readonly<Record<string, string>> = {
  'The platform rejected the account credentials': '对方不接受填写的账号凭据',
  'The platform could not be reached': '连不上对方，请检查地址和端口，并确认对方程序正在运行',
  'The connection attempt timed out': '连接超时，对方没有响应',
  'The account configuration is incomplete or invalid': '账号配置不完整或有误',
  'The account process exited during start-up': '账号进程在启动时退出了',
  'The account failed to start': '账号启动失败',
};

/** The reason an account is not connected, in the operator's language; unknown text is shown as sent. */
export function failureText(message: string, t: (source: string) => string): string {
  const [, summary = '', code = ''] = /^(.+) \(([^()\s]+)\)$/u.exec(message) ?? [];
  const text = FAILURE_TEXT[summary];
  return text ? `${t(text)} (${code})` : t(message);
}

/** Whether only programs on the bot's own machine can open this address. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || hostname.startsWith('127.');
  } catch {
    return false;
  }
}

/** Address of the bot Host the Console is connected to; the Console page itself may be served from another site. */
export function previewCallbackUrl(path: string, kind: 'ws' | 'http'): string {
  const cleanPath = path.trim().startsWith('/') ? path.trim() : `/${path.trim() || 'onebot/v12/ws'}`;
  const base = getApiBase().replace(/\/+$/u, '');
  if (/^https?:\/\//iu.test(base)) return `${kind === 'ws' ? base.replace(/^http/iu, 'ws') : base}${cleanPath}`;
  const baseProtocol = kind === 'ws' ? 'ws:' : 'http:';
  return `${baseProtocol}//127.0.0.1:8086${cleanPath}`;
}

export async function copyTextSafe(value: string): Promise<boolean> {
  if (!value || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function navigateSpa(path: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  } catch {
    window.location.assign(path);
  }
}

export function buildScopeChatHref(endpointId: string): string {
  return `/scope/onebot12/${encodeURIComponent(endpointId)}`;
}

export function safeArray<T>(input: unknown): readonly T[] {
  return Array.isArray(input) ? (input as readonly T[]) : [];
}

export function safeRecord<T extends object>(input: unknown): Partial<T> {
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Partial<T>) : {};
}

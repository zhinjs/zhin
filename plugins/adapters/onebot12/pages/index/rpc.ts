import { apiFetch, handleUnauthorized, resolvePluginId } from '@zhin.js/client';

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

export function previewCallbackUrl(path: string, kind: 'ws' | 'http'): string {
  const cleanPath = path.trim().startsWith('/') ? path.trim() : `/${path.trim() || 'onebot/v12/ws'}`;
  if (typeof window !== 'undefined' && window.location?.host) {
    const isHttps = window.location.protocol === 'https:';
    const protocol = kind === 'ws' ? (isHttps ? 'wss:' : 'ws:') : window.location.protocol;
    return `${protocol}//${window.location.host}${cleanPath}`;
  }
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

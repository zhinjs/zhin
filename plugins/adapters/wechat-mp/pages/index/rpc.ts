import {
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolvePluginId,
} from '@zhin.js/client';
import type { WorkbenchLocale } from './types.js';

const ALPHANUMERIC_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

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

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  input?: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<T> {
  const authSnapshot = { apiBase: getApiBase(), token: getToken() };
  const response = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: `plugin.${pluginId}.${method}`,
      requestId: Date.now(),
      ...(input === undefined ? {} : { data: input }),
    }),
    signal,
  });

  if (response.status === 401) {
    handleUnauthorized(authSnapshot);
  }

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
  return (parsed as T) ?? ({} as T);
}

export async function resolveWechatMpPluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'wechat-mp';
  try {
    const resolved = await resolvePluginId({ adapter: 'wechat-mp', fallback: 'wechat-mp' });
    return resolved || 'wechat-mp';
  } catch {
    return 'wechat-mp';
  }
}

export function normalizeWebhookPathClient(raw?: string): string {
  const value = (raw ?? '').trim();
  if (!value) return '/wechat/webhook';
  return value.startsWith('/') ? value : `/${value}`;
}

export function buildWebhookCallbackUrl(webhookPath?: string): string {
  const normalized = normalizeWebhookPathClient(webhookPath);
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return normalized;
}

/** 使用安全随机数 (`crypto.getRandomValues`) + 拒绝采样生成指定长度字母数字串。 */
function generateSecureAlphanumeric(length: number, locale: WorkbenchLocale): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error(
      locale === 'en'
        ? 'Secure random generator (crypto.getRandomValues) is unavailable; please enter this value manually.'
        : '当前环境不支持安全随机数生成器（crypto.getRandomValues 不可用），请手动输入密钥。',
    );
  }
  const charsetLen = ALPHANUMERIC_CHARS.length; // 62
  const maxValid = Math.floor(256 / charsetLen) * charsetLen; // 248, zero modulo bias
  const buf = new Uint8Array(Math.max(32, length * 2));
  let result = '';
  while (result.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < length; i++) {
      const byte = buf[i]!;
      if (byte < maxValid) {
        result += ALPHANUMERIC_CHARS[byte % charsetLen]!;
      }
    }
  }
  return result;
}

/** 生成 43 位微信公众平台 EncodingAESKey。 */
export function generateEncodingAESKey(locale: WorkbenchLocale = 'zh-CN'): string {
  return generateSecureAlphanumeric(43, locale);
}

/** 生成 32 位微信公众平台服务器配置 Token。 */
export function generateVerificationToken(locale: WorkbenchLocale = 'zh-CN'): string {
  return generateSecureAlphanumeric(32, locale);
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

export function describeWechatMpError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 wechat-mp 读写权限。`;
    }
    if (error.code === 'conflict') {
      return locale === 'en'
        ? `${action}: account list or revision changed, please refresh and retry.`
        : `${action}：账号清单或配置版本已变化，请刷新后再试。`;
    }
    if (error.code === 'commit_unknown') {
      return locale === 'en'
        ? `${action}: commit state unknown, please refresh first.`
        : `${action}：提交结果尚未确认，请先刷新核实，切勿重复提交。`;
    }
    return `${action}：${error.message}`;
  }
  if (error instanceof Error && error.message) {
    return `${action}：${error.message}`;
  }
  return locale === 'en' ? `${action}: unknown error` : `${action}：发生未知错误`;
}

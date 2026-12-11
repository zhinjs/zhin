import {
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolvePluginId,
} from '@zhin.js/client';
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

export async function resolveBilibiliLivePluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'bilibili-live';
  try {
    const resolved = await resolvePluginId({ adapter: 'bilibili-live', fallback: 'bilibili-live' });
    return resolved || 'bilibili-live';
  } catch {
    return 'bilibili-live';
  }
}

/** 从直播间 URL 或纯数字文本中提取 B 站直播间房号。 */
export function extractRoomIdInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/u.test(trimmed)) return trimmed;
  const match = /live\.bilibili\.com\/(\d+)/iu.exec(trimmed);
  if (match?.[1]) return match[1];
  return trimmed;
}

/** 从浏览器 Cookie 整串中解析 SESSDATA、bili_jct、buvid3（仅解析需要的键）。 */
export function extractBilibiliCookieParts(rawCookie: string): {
  readonly sessdata?: string;
  readonly biliJct?: string;
  readonly buvid3?: string;
} {
  let sessdata: string | undefined;
  let biliJct: string | undefined;
  let buvid3: string | undefined;
  for (const part of rawCookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!val) continue;
    if (name === 'SESSDATA') sessdata = val;
    else if (name === 'bili_jct') biliJct = val;
    else if (name === 'buvid3') buvid3 = val;
  }
  return {
    ...(sessdata ? { sessdata } : {}),
    ...(biliJct ? { biliJct } : {}),
    ...(buvid3 ? { buvid3 } : {}),
  };
}

export function describeBilibiliLiveError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 bilibili-live 读写权限。`;
    }
    if (error.code === 'conflict') {
      return locale === 'en'
        ? `${action}: account state changed, please refresh and retry.`
        : `${action}：账号清单或配置版本已变化，请刷新后再试。`;
    }
    if (error.code === 'commit_unknown') {
      return locale === 'en'
        ? `${action}: commit status unknown, please refresh first.`
        : `${action}：提交结果尚未确认，请先刷新核实，切勿重复提交。`;
    }
    return `${action}：${error.message}`;
  }
  if (error instanceof Error && error.message) {
    return `${action}：${error.message}`;
  }
  return locale === 'en' ? `${action}: unknown error` : `${action}：发生未知错误`;
}

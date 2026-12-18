import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';

/**
 * 单次音乐平台请求（连接 + 读完响应体）的超时。
 * 之前所有请求都不带超时，接口卡住时命令要等到底层连接超时（约 5 分钟）才返回。
 */
export const MUSIC_REQUEST_TIMEOUT_MS = 10_000;

export type MusicRequestErrorKind = 'timeout' | 'network';

/** 音乐平台请求超时或连不上时抛出；面向用户的文案用 {@link describeMusicError} 生成。 */
export class MusicRequestError extends Error {
  readonly kind: MusicRequestErrorKind;
  readonly host: string;
  readonly timeoutMs: number;

  constructor(kind: MusicRequestErrorKind, host: string, timeoutMs: number, options?: { cause?: unknown }) {
    super(
      kind === 'timeout'
        ? `Request to ${host} timed out after ${timeoutMs}ms`
        : `Request to ${host} failed`,
      options,
    );
    this.name = 'MusicRequestError';
    this.kind = kind;
    this.host = host;
    this.timeoutMs = timeoutMs;
  }
}

export function isMusicRequestError(error: unknown): error is MusicRequestError {
  return error instanceof MusicRequestError;
}

function hostOf(input: string | URL): string {
  try {
    return new URL(String(input)).host;
  } catch {
    return String(input);
  }
}

function isConnectionFailure(error: unknown): boolean {
  return error instanceof TypeError && error.cause !== undefined;
}

function isTimeoutError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'TimeoutError';
}

/**
 * 带超时地请求音乐平台，并在同一超时内读完响应体。
 *
 * - 超时（含读响应体时超时）→ `MusicRequestError('timeout')`
 * - 连接失败（DNS、拒绝连接等，`fetch` 抛出带 cause 的 TypeError）→ `MusicRequestError('network')`
 * - `read` 里的解析错误、调用方自己的 `signal` 取消照原样抛出
 */
export async function musicRequest<T>(
  input: string | URL,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
  timeoutMs: number = MUSIC_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  const host = hostOf(input);
  const timedOut = (error: unknown) =>
    (timeoutSignal.aborted && !init.signal?.aborted) || (!init.signal?.aborted && isTimeoutError(error));

  let response: Response;
  try {
    response = await fetch(input, { ...init, signal });
  } catch (error) {
    if (timedOut(error)) throw new MusicRequestError('timeout', host, timeoutMs, { cause: error });
    // undici 的连接失败是带 cause（ECONNREFUSED、ENOTFOUND…）的 `TypeError: fetch failed`；
    // 没有 cause 的错误（如 Cookie 里有非 Latin-1 字符）是请求本身有问题，不要报成网络故障。
    if (init.signal?.aborted || !isConnectionFailure(error)) throw error;
    throw new MusicRequestError('network', host, timeoutMs, { cause: error });
  }
  try {
    return await read(response);
  } catch (error) {
    if (timedOut(error)) throw new MusicRequestError('timeout', host, timeoutMs, { cause: error });
    throw error;
  }
}

/** 把请求错误转成面向用户的提示；其他错误保留原消息。 */
export function describeMusicError(error: unknown, locale: Locale = 'zh-CN'): string {
  if (isMusicRequestError(error)) {
    return error.kind === 'timeout'
      ? t(locale, 'requestTimeout', { host: error.host, seconds: Math.round(error.timeoutMs / 1000) })
      : t(locale, 'requestFailed', { host: error.host });
  }
  return error instanceof Error ? error.message : String(error);
}

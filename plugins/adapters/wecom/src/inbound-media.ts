import type { EndpointFetchedMedia } from 'zhin.js/adapter';

/** Maximum inbound media size fetched with WeCom credentials (10 MiB). */
export const WECOM_INBOUND_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
/** End-to-end timeout for an authenticated WeCom media fetch (10 seconds). */
export const WECOM_INBOUND_MEDIA_TIMEOUT_MS = 10_000;

export interface WecomInboundMediaStreamBody {
  getReader(): {
    read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
    cancel(): Promise<unknown>;
    releaseLock(): void;
  };
  cancel?(): Promise<unknown>;
}

export interface WecomInboundMediaResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  readonly body?: WecomInboundMediaStreamBody | null;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export type WecomInboundMediaFetch = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly redirect?: RequestRedirect;
    readonly signal?: AbortSignal;
  },
) => Promise<WecomInboundMediaResponse>;

/**
 * Validates that `rawUrl` is an HTTPS WeCom media API URL (`https://qyapi.weixin.qq.com/cgi-bin/media/...`)
 * without embedded credentials or non-default ports. `access_token` must NEVER be sent anywhere else.
 */
export function parseVerifiedWecomMediaUrl(rawUrl: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username !== '' || parsed.password !== '') return undefined;
  if (parsed.port !== '' && parsed.port !== '443') return undefined;
  const bareHost = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
  if (bareHost !== 'qyapi.weixin.qq.com') return undefined;
  if (!parsed.pathname.startsWith('/cgi-bin/media/')) return undefined;
  return parsed;
}

async function readBoundedBytes(
  response: WecomInboundMediaResponse,
  maxBytes: number,
): Promise<Uint8Array | undefined> {
  const declaredHeader = response.headers?.get('content-length');
  if (declaredHeader) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      void response.body?.cancel?.().catch(() => {});
      return undefined;
    }
  }
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return undefined;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (total === 0) return undefined;
    return Buffer.concat(chunks, total);
  }
  if (typeof response.arrayBuffer === 'function') {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > 0 && buf.byteLength <= maxBytes ? buf : undefined;
  }
  return undefined;
}

export interface WecomInboundMediaFetcherOptions {
  readonly getAccessToken: () => Promise<string>;
  readonly fetchImpl: WecomInboundMediaFetch;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
}

/**
 * Fetches authenticated WeCom media from `qyapi.weixin.qq.com/cgi-bin/media/...` using the
 * endpoint's active `access_token`. Never sends credentials to non-WeCom hosts or across redirects.
 */
export function createWecomInboundMediaFetcher(
  options: WecomInboundMediaFetcherOptions,
): (url: string) => Promise<EndpointFetchedMedia | undefined> {
  const maxBytes = options.maxBytes ?? WECOM_INBOUND_MEDIA_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? WECOM_INBOUND_MEDIA_TIMEOUT_MS;

  return async (rawUrl: string): Promise<EndpointFetchedMedia | undefined> => {
    const parsed = parseVerifiedWecomMediaUrl(rawUrl);
    if (!parsed) return undefined;

    let token: string;
    try {
      token = (await options.getAccessToken()).trim();
    } catch {
      return undefined;
    }
    if (!token) return undefined;

    const authed = new URL(parsed.href);
    authed.searchParams.set('access_token', token);

    let response: WecomInboundMediaResponse;
    try {
      response = await options.fetchImpl(authed.href, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return undefined;
    }

    if (!response.ok) {
      void response.body?.cancel?.().catch(() => {});
      return undefined;
    }

    const contentType = response.headers?.get('content-type')?.split(';')[0]?.trim().toLowerCase() || undefined;
    if (contentType === 'application/json') {
      void response.body?.cancel?.().catch(() => {});
      return undefined;
    }

    let bytes: Uint8Array | undefined;
    try {
      bytes = await readBoundedBytes(response, maxBytes);
    } catch {
      return undefined;
    }
    if (!bytes) return undefined;

    return contentType ? { bytes, contentType } : { bytes };
  };
}

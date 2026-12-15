import type { EndpointFetchedMedia } from 'zhin.js/adapter';

/** Maximum inbound media size fetched with Lark credentials (10 MiB). */
export const LARK_INBOUND_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
/** End-to-end timeout for an authenticated Lark media fetch (10 seconds). */
export const LARK_INBOUND_MEDIA_TIMEOUT_MS = 10_000;

const VERIFIED_LARK_API_HOSTS: ReadonlySet<string> = new Set([
  'open.feishu.cn',
  'open.larksuite.com',
]);

export interface LarkInboundMediaStreamBody {
  getReader(): {
    read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
    cancel(): Promise<unknown>;
    releaseLock(): void;
  };
  cancel?(): Promise<unknown>;
}

export interface LarkInboundMediaResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  readonly body?: LarkInboundMediaStreamBody | null;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export type LarkInboundMediaFetch = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly redirect?: RequestRedirect;
    readonly signal?: AbortSignal;
  },
) => Promise<LarkInboundMediaResponse>;

/**
 * Validates that `rawUrl` is an HTTPS Lark/Feishu Open API endpoint (`/open-apis/...`) without
 * embedded credentials or non-default ports. Tenant tokens must NEVER be sent anywhere else.
 */
export function parseVerifiedLarkMediaUrl(rawUrl: string): URL | undefined {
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
  if (!VERIFIED_LARK_API_HOSTS.has(bareHost)) return undefined;
  if (!parsed.pathname.startsWith('/open-apis/')) return undefined;
  return parsed;
}

async function readBoundedBytes(
  response: LarkInboundMediaResponse,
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

export interface LarkInboundMediaFetcherOptions {
  readonly getAccessToken: () => Promise<string>;
  readonly fetchImpl: LarkInboundMediaFetch;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
}

/**
 * Fetches authenticated Lark/Feishu Open API media using `Authorization: Bearer <tenantAccessToken>`.
 * Never sends credentials to non-Lark hosts or across redirects.
 */
export function createLarkInboundMediaFetcher(
  options: LarkInboundMediaFetcherOptions,
): (url: string) => Promise<EndpointFetchedMedia | undefined> {
  const maxBytes = options.maxBytes ?? LARK_INBOUND_MEDIA_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? LARK_INBOUND_MEDIA_TIMEOUT_MS;

  return async (rawUrl: string): Promise<EndpointFetchedMedia | undefined> => {
    const parsed = parseVerifiedLarkMediaUrl(rawUrl);
    if (!parsed) return undefined;

    let token: string;
    try {
      token = (await options.getAccessToken()).trim();
    } catch {
      return undefined;
    }
    if (!token) return undefined;

    let response: LarkInboundMediaResponse;
    try {
      response = await options.fetchImpl(parsed.href, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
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

import type { EndpointFetchedMedia } from 'zhin.js/adapter';

/** Maximum inbound media size fetched with Slack credentials (10 MiB). */
export const SLACK_INBOUND_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
/** End-to-end timeout for an authenticated Slack media fetch (10 seconds). */
export const SLACK_INBOUND_MEDIA_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export type SlackInboundMediaFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

/** Returns true only for verified Slack-hosted file download hosts. */
export function isSlackFileHost(hostname: string): boolean {
  const bare = hostname.toLowerCase().replace(/\.+$/u, '');
  return (
    bare === 'files.slack.com'
    || bare === 'files-origin.slack.com'
    || (bare.endsWith('.slack-files.com') && bare.length > '.slack-files.com'.length)
  );
}

/**
 * Validates that `rawUrl` is an HTTPS URL on a verified Slack file host without embedded
 * credentials or non-default ports. Credentials must NEVER be sent to any URL failing this check.
 */
export function parseVerifiedSlackMediaUrl(rawUrl: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username !== '' || parsed.password !== '') return undefined;
  if (parsed.port !== '' && parsed.port !== '443') return undefined;
  if (!isSlackFileHost(parsed.hostname)) return undefined;
  return parsed;
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  const declaredHeader = response.headers.get('content-length');
  if (declaredHeader) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      void response.body?.cancel().catch(() => {});
      return undefined;
    }
  }
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > 0 && buf.byteLength <= maxBytes ? buf : undefined;
  }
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

export interface SlackInboundMediaFetcherOptions {
  readonly getBotToken: () => string | undefined;
  readonly fetchImpl?: SlackInboundMediaFetch;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
}

/**
 * Fetches private Slack-hosted media with `Authorization: Bearer <botToken>`.
 * Strictly restricts token transmission to verified Slack file hosts over HTTPS,
 * including across manual redirects, and enforces size + timeout bounds.
 */
export function createSlackInboundMediaFetcher(
  options: SlackInboundMediaFetcherOptions,
): (url: string) => Promise<EndpointFetchedMedia | undefined> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const maxBytes = options.maxBytes ?? SLACK_INBOUND_MEDIA_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? SLACK_INBOUND_MEDIA_TIMEOUT_MS;

  return async (rawUrl: string): Promise<EndpointFetchedMedia | undefined> => {
    let current = parseVerifiedSlackMediaUrl(rawUrl);
    if (!current) return undefined;

    const token = options.getBotToken()?.trim();
    if (!token) return undefined;

    const signal = AbortSignal.timeout(timeoutMs);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let response: Response;
      try {
        response = await fetchImpl(current.href, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          redirect: 'manual',
          signal,
        });
      } catch {
        return undefined;
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        void response.body?.cancel().catch(() => {});
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) return undefined;
        let nextUrl: string;
        try {
          nextUrl = new URL(location, current).href;
        } catch {
          return undefined;
        }
        const verifiedNext = parseVerifiedSlackMediaUrl(nextUrl);
        if (!verifiedNext) return undefined;
        current = verifiedNext;
        continue;
      }

      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return undefined;
      }

      let bytes: Uint8Array | undefined;
      try {
        bytes = await readBoundedBytes(response, maxBytes);
      } catch {
        return undefined;
      }
      if (!bytes) return undefined;

      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || undefined;
      return contentType ? { bytes, contentType } : { bytes };
    }

    return undefined;
  };
}

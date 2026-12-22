import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { pinnedFetch } from '@zhin.js/kernel';
import type { ConsoleProxyMediaKind, ConsoleProxyMediaResult } from '@zhin.js/console';

/** Maximum response payload accepted by the Host media proxy (10 MiB). */
export const MEDIA_PROXY_MAX_BYTES = 10 * 1024 * 1024;
/** Default end-to-end timeout for a media proxy fetch (10 seconds). */
export const MEDIA_PROXY_TIMEOUT_MS = 10_000;
/** Maximum manual redirect hops followed per fetch attempt. */
export const MEDIA_PROXY_MAX_REDIRECTS = 3;

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Host-internal endpoints inside otherwise public IPv4 space (Azure WireServer). */
const HOST_INTERNAL_IPV4: ReadonlySet<string> = new Set(['168.63.129.16']);

/**
 * IPv6 allow-list: only global unicast (`2000::/3`) minus special-purpose / tunneling /
 * documentation ranges is considered public. Everything else (unspecified, loopback, ULA,
 * link-local, site-local, multicast, NAT64, IPv4-compatible) is refused.
 */
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6');

const SPECIAL_GLOBAL_IPV6 = new BlockList();
for (const [base, bits] of [
  ['2001::', 32],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  SPECIAL_GLOBAL_IPV6.addSubnet(base, bits, 'ipv6');
}

const FORBIDDEN_ACTIVE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'application/javascript',
  'text/javascript',
  'application/ecmascript',
  'text/ecmascript',
  'text/xml',
  'application/xml',
]);

export interface MediaProxyDnsLookupAddress {
  readonly address: string;
  readonly family: number;
}

export type MediaProxyDnsLookup = (
  hostname: string,
  options: { readonly all: true },
) => Promise<readonly MediaProxyDnsLookupAddress[]>;

export type MediaProxyFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface MediaProxyFetchedPayload {
  readonly bytes: Uint8Array;
  readonly contentType?: string;
}

export type MediaProxyFetchMedia = (
  url: string,
) => Promise<MediaProxyFetchedPayload | undefined>;

export interface ProxySafeMediaOptions {
  readonly kind?: ConsoleProxyMediaKind;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
  readonly signal?: AbortSignal;
  /**
   * Optional platform-agnostic authenticated fetcher invoked after SSRF validation when an
   * unauthenticated fetch fails (for example HTTP 401/403 or an HTML login wall). Returned bytes
   * are still validated against `maxBytes` and magic-byte MIME rules.
   */
  readonly fetchMedia?: MediaProxyFetchMedia;
  /**
   * Optional platform-agnostic refresher invoked at most once when an SSRF-validated initial fetch
   * fails with a non-2xx HTTP status or network error.
   */
  readonly refreshMediaUrl?: (url: string) => Promise<string | undefined>;
  /** Override DNS resolution (for unit tests). */
  readonly lookup?: MediaProxyDnsLookup;
  /** Override the request, which otherwise connects only to the checked addresses (for unit tests). */
  readonly fetchImpl?: MediaProxyFetch;
}

/** Returns true when `address` is loopback, private, link-local, CGNAT, ULA, multicast, unspecified, or invalid. */
export function isBlockedMediaIpAddress(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/gu, '');
  const version = isIP(normalized);
  if (version === 4) {
    const octets = normalized.split('.').map(Number);
    const [a, b, c] = octets;
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b! >= 64 && b! <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b! >= 16 && b! <= 31)
      || (a === 192 && b === 0)
      || (a === 192 && b === 88 && c === 99)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a! >= 224
      || HOST_INTERNAL_IPV4.has(normalized);
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(normalized)?.[1];
    if (mappedDotted) return isBlockedMediaIpAddress(mappedDotted);
    let canonical: string;
    try {
      canonical = new URL(`http://[${normalized}]/`).hostname.slice(1, -1);
    } catch {
      return true;
    }
    if (canonical === '::' || canonical === '::1') return true;
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/iu.exec(canonical);
    if (mappedHex) {
      const high = Number.parseInt(mappedHex[1]!, 16);
      const low = Number.parseInt(mappedHex[2]!, 16);
      return isBlockedMediaIpAddress([high >>> 8, high & 255, low >>> 8, low & 255].join('.'));
    }
    return !GLOBAL_IPV6.check(canonical, 'ipv6') || SPECIAL_GLOBAL_IPV6.check(canonical, 'ipv6');
  }
  return true;
}

/** Returns true when `hostname` is a local, internal, metadata, or non-public IP literal host. */
export function isBlockedMediaHostname(hostname: string): boolean {
  const bare = hostname.toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.+$/u, '');
  if (!bare) return true;
  if (isIP(bare)) return isBlockedMediaIpAddress(bare);
  return (
    bare === 'localhost'
    || bare.endsWith('.localhost')
    || bare.endsWith('.local')
    || bare.endsWith('.internal')
    || bare.endsWith('.onion')
    || bare === 'metadata.google.internal'
    || bare === 'metadata.google.com'
  );
}

/** Sniff raster image MIME type strictly from magic bytes. Never returns `image/svg+xml`. */
export function sniffImageMimeType(bytes: Uint8Array): string | undefined {
  if (bytes.length < 2) return undefined;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // AVIF: ISO BMFF `ftyp` box with `avif` or `avis` major/compatible brand
  if (
    bytes.length >= 12
    && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    const majorBrand = ascii4(bytes, 8);
    if (majorBrand === 'avif' || majorBrand === 'avis') return 'image/avif';
    const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
    const end = Math.min(bytes.length, boxSize >= 16 ? boxSize : bytes.length, 64);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      const brand = ascii4(bytes, offset);
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
    }
  }
  return undefined;
}

function ascii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
}

function sniffNonImageMediaMimeType(bytes: Uint8Array, kind: ConsoleProxyMediaKind): string | undefined {
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = ascii4(bytes, 8);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    return kind === 'audio' ? 'audio/mp4' : 'video/mp4';
  }
  // WebM / Matroska: 1A 45 DF A3
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return kind === 'audio' ? 'audio/webm' : 'video/webm';
  }
  // Ogg: OggS
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return kind === 'video' ? 'video/ogg' : 'audio/ogg';
  }
  // WAV: RIFF....WAVE
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) {
    return 'audio/wav';
  }
  // FLAC: fLaC
  if (bytes.length >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return 'audio/flac';
  }
  // MP3: ID3 or frame sync
  if (
    (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
    || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }
  return undefined;
}

function hasForbiddenActivePrefix(bytes: Uint8Array): boolean {
  const sample = Buffer.from(bytes.subarray(0, 256))
    .toString('utf8')
    .replace(/^\uFEFF/u, '')
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<svg')
    || sample.startsWith('<?xml')
    || sample.startsWith('<!doctype')
    || sample.startsWith('<html')
    || sample.startsWith('<script')
    || sample.startsWith('<iframe')
    || sample.startsWith('<object')
    || sample.startsWith('<embed')
  );
}

function normalizeContentType(header: string | null): string | undefined {
  if (!header) return undefined;
  const normalized = header.split(';')[0]?.trim().toLowerCase();
  return normalized || undefined;
}

/** A URL that passed every check, with the only addresses a request for it may connect to. */
interface ValidatedMediaUrl {
  readonly url: URL;
  readonly addresses: readonly string[];
}

async function validateAndResolveUrl(
  rawUrl: string,
  lookup: MediaProxyDnsLookup,
): Promise<{ readonly ok: true; readonly url: URL; readonly addresses: readonly string[] } | { readonly ok: false; readonly error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid media URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'URLs with embedded credentials are not allowed' };
  }
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.+$/u, '');
  if (isBlockedMediaHostname(bareHost)) {
    return { ok: false, error: `Blocked non-public media host: ${parsed.hostname}` };
  }
  let addresses: readonly string[] = [bareHost];
  if (isIP(bareHost) === 0) {
    let records: readonly MediaProxyDnsLookupAddress[];
    try {
      records = await lookup(bareHost, { all: true });
    } catch {
      return { ok: false, error: `Failed to resolve media host: ${parsed.hostname}` };
    }
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: false, error: `No DNS records found for media host: ${parsed.hostname}` };
    }
    for (const record of records) {
      if (!record?.address || isBlockedMediaIpAddress(record.address)) {
        return { ok: false, error: `Blocked non-public resolved address for host: ${parsed.hostname}` };
      }
    }
    addresses = records.map(record => record.address);
  }
  return { ok: true, url: parsed, addresses };
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly bytes: Buffer } | { readonly ok: false; readonly error: string }> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, error: `Media exceeds maximum allowed size of ${maxBytes} bytes` };
    }
  }
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      return { ok: false, error: `Media exceeds maximum allowed size of ${maxBytes} bytes` };
    }
    return { ok: true, bytes: buffer };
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
        return { ok: false, error: `Media exceeds maximum allowed size of ${maxBytes} bytes` };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return { ok: true, bytes: Buffer.concat(chunks, total) };
}

type AttemptResult =
  | { readonly ok: true; readonly dataUrl: string; readonly mimeType: string; readonly byteLength: number }
  | {
    readonly ok: false;
    readonly error: string;
    readonly retryable?: boolean;
    readonly ssrfBlocked?: boolean;
    readonly tooLarge?: boolean;
  };

function validateMediaPayload(
  bytes: Uint8Array,
  rawContentType: string | null | undefined,
  kind: ConsoleProxyMediaKind,
  maxBytes: number,
): AttemptResult {
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      error: `Media exceeds maximum allowed size of ${maxBytes} bytes`,
      retryable: false,
      tooLarge: true,
    };
  }
  const declaredMime = normalizeContentType(rawContentType ?? null);
  if (declaredMime && FORBIDDEN_ACTIVE_MIME_TYPES.has(declaredMime)) {
    return { ok: false, error: `Disallowed media MIME type: ${declaredMime}`, retryable: false };
  }
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Upstream returned an empty media payload', retryable: true };
  }
  if (hasForbiddenActivePrefix(bytes)) {
    return { ok: false, error: 'Disallowed active markup content detected', retryable: false };
  }

  const resolvedMime = resolveSafeMimeType(bytes, declaredMime, kind);
  if (!resolvedMime) {
    return {
      ok: false,
      error: kind === 'image'
        ? 'Payload is not a supported raster image (PNG, JPEG, GIF, WebP, BMP, or AVIF)'
        : `Unsupported media payload for kind "${kind}"`,
      retryable: false,
    };
  }

  const buffer = Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    ok: true,
    dataUrl: `data:${resolvedMime};base64,${buffer.toString('base64')}`,
    mimeType: resolvedMime,
    byteLength: bytes.byteLength,
  };
}

async function fetchMediaAttempt(
  initialUrl: string,
  options: {
    readonly kind: ConsoleProxyMediaKind;
    readonly maxBytes: number;
    readonly timeoutMs: number;
    readonly maxRedirects: number;
    readonly signal?: AbortSignal;
    readonly lookup: MediaProxyDnsLookup;
    readonly fetchImpl?: MediaProxyFetch;
  },
  prevalidatedInitial?: ValidatedMediaUrl,
): Promise<AttemptResult> {
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  let currentUrl = initialUrl;
  for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
    let target: ValidatedMediaUrl;
    if (hop === 0 && prevalidatedInitial) {
      target = prevalidatedInitial;
    } else {
      const validation = await validateAndResolveUrl(currentUrl, options.lookup);
      if (!validation.ok) {
        return { ok: false, error: validation.error, retryable: false, ssrfBlocked: true };
      }
      target = validation;
    }
    const validatedUrl = target.url;

    let response: Response;
    try {
      signal.throwIfAborted();
      response = options.fetchImpl
        ? await options.fetchImpl(validatedUrl.href, { method: 'GET', redirect: 'manual', signal })
        : await pinnedFetch(validatedUrl, target.addresses, { signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: `Failed to fetch media: ${message}`, retryable: true };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      void response.body?.cancel().catch(() => {});
      const location = response.headers.get('location');
      if (!location) {
        return { ok: false, error: `Redirect response (${response.status}) missing Location header`, retryable: true };
      }
      if (hop === options.maxRedirects) {
        return { ok: false, error: `Too many redirects (max ${options.maxRedirects})`, retryable: false };
      }
      try {
        currentUrl = new URL(location, validatedUrl).href;
      } catch {
        return { ok: false, error: 'Invalid redirect Location URL', retryable: false };
      }
      continue;
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, error: `Upstream returned HTTP ${response.status}`, retryable: true };
    }

    const rawContentType = response.headers.get('content-type');
    const declaredMime = normalizeContentType(rawContentType);
    if (declaredMime && FORBIDDEN_ACTIVE_MIME_TYPES.has(declaredMime)) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, error: `Disallowed media MIME type: ${declaredMime}`, retryable: false };
    }

    let readResult: Awaited<ReturnType<typeof readBoundedResponseBytes>>;
    try {
      readResult = await readBoundedResponseBytes(response, options.maxBytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: `Failed while reading media stream: ${message}`, retryable: true };
    }
    if (!readResult.ok) {
      return { ok: false, error: readResult.error, retryable: false, tooLarge: true };
    }

    return validateMediaPayload(readResult.bytes, rawContentType, options.kind, options.maxBytes);
  }

  return { ok: false, error: `Too many redirects (max ${options.maxRedirects})`, retryable: false };
}

function resolveSafeMimeType(
  bytes: Uint8Array,
  declaredMime: string | undefined,
  kind: ConsoleProxyMediaKind,
): string | undefined {
  const sniffedImage = sniffImageMimeType(bytes);
  if (kind === 'image') {
    return sniffedImage;
  }
  if (kind === 'video') {
    const sniffed = sniffNonImageMediaMimeType(bytes, kind);
    if (sniffed?.startsWith('video/')) return sniffed;
    if (declaredMime?.startsWith('video/')) return declaredMime;
    return undefined;
  }
  if (kind === 'audio') {
    const sniffed = sniffNonImageMediaMimeType(bytes, kind);
    if (sniffed?.startsWith('audio/')) return sniffed;
    if (declaredMime?.startsWith('audio/')) return declaredMime;
    return undefined;
  }
  // `file`: allow sniffed image/media MIME or any non-forbidden declared MIME, defaulting to octet-stream.
  if (sniffedImage) return sniffedImage;
  const sniffedMedia = sniffNonImageMediaMimeType(bytes, kind);
  if (sniffedMedia) return sniffedMedia;
  if (declaredMime && !FORBIDDEN_ACTIVE_MIME_TYPES.has(declaredMime)) return declaredMime;
  return 'application/octet-stream';
}

/**
 * SSRF-safe server-side media proxy helper used by the authenticated `endpoint.proxy_media` RPC.
 * Validates URL scheme, credentials, hostnames, DNS-resolved IPs, redirect targets, byte size,
 * timeout, and magic-byte MIME signatures. Optionally falls back to an Endpoint's `fetchMedia` hook
 * (for authenticated platform media) or retries once via `refreshMediaUrl`.
 */
export async function proxySafeMediaUrl(
  url: string,
  options: ProxySafeMediaOptions = {},
): Promise<ConsoleProxyMediaResult> {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) {
    return { ok: false, error: 'Media URL is required' };
  }

  const attemptOptions = {
    kind: options.kind ?? 'image',
    maxBytes: options.maxBytes ?? MEDIA_PROXY_MAX_BYTES,
    timeoutMs: options.timeoutMs ?? MEDIA_PROXY_TIMEOUT_MS,
    maxRedirects: options.maxRedirects ?? MEDIA_PROXY_MAX_REDIRECTS,
    signal: options.signal,
    lookup: options.lookup ?? dnsLookup,
    fetchImpl: options.fetchImpl,
  } as const;

  // ALWAYS validate SSRF constraints on the target URL before touching network or any endpoint hook.
  const initialValidation = await validateAndResolveUrl(trimmed, attemptOptions.lookup);
  if (!initialValidation.ok) {
    return { ok: false, error: initialValidation.error };
  }

  const first = await fetchMediaAttempt(trimmed, attemptOptions, initialValidation);
  if (first.ok) {
    return {
      ok: true,
      dataUrl: first.dataUrl,
      mimeType: first.mimeType,
      byteLength: first.byteLength,
    };
  }

  if (!first.ssrfBlocked && !first.tooLarge && options.fetchMedia) {
    let fetched: MediaProxyFetchedPayload | undefined;
    try {
      fetched = await options.fetchMedia(trimmed);
    } catch {
      fetched = undefined;
    }
    if (fetched && fetched.bytes instanceof Uint8Array) {
      const validated = validateMediaPayload(
        fetched.bytes,
        fetched.contentType,
        attemptOptions.kind,
        attemptOptions.maxBytes,
      );
      if (validated.ok) {
        return {
          ok: true,
          dataUrl: validated.dataUrl,
          mimeType: validated.mimeType,
          byteLength: validated.byteLength,
        };
      }
      return { ok: false, error: validated.error };
    }
  }

  if (first.retryable && options.refreshMediaUrl) {
    let refreshed: string | undefined;
    try {
      refreshed = await options.refreshMediaUrl(trimmed);
    } catch {
      refreshed = undefined;
    }
    const refreshedUrl = typeof refreshed === 'string' ? refreshed.trim() : '';
    if (refreshedUrl) {
      const retry = await fetchMediaAttempt(refreshedUrl, attemptOptions);
      if (retry.ok) {
        return {
          ok: true,
          dataUrl: retry.dataUrl,
          mimeType: retry.mimeType,
          byteLength: retry.byteLength,
          refreshedUrl,
        };
      }
      return { ok: false, error: retry.error };
    }
  }

  return { ok: false, error: first.error };
}

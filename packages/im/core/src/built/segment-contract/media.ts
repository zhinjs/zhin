import type { MediaRef, Segment } from './types.js';
import { isMediaRef } from './validate.js';

export { isMediaRef };

/** 入站段携带媒体引用的段类型（纯文本视图无法承载的信息）。 */
const MEDIA_SEGMENT_TYPES = new Set(['image', 'audio', 'video', 'file']);

export interface SegmentMediaRef {
  readonly type: string;
  readonly media: MediaRef;
}

/**
 * 从入站 canonical 段收集媒体引用（image / audio / video / file）。
 * 只认 canonical `data.media`；无媒体段时返回空数组（调用方无需特判 undefined）。
 */
export function collectSegmentMedia(segments: readonly Segment[] | undefined): SegmentMediaRef[] {
  if (!segments?.length) return [];
  const out: SegmentMediaRef[] = [];
  for (const segment of segments) {
    if (!segment || typeof segment.type !== 'string' || !MEDIA_SEGMENT_TYPES.has(segment.type)) {
      continue;
    }
    const media = (segment.data as Record<string, unknown> | undefined)?.media;
    if (isMediaRef(media)) out.push({ type: segment.type, media });
  }
  return out;
}

/**
 * Whether a media value carries the bytes inline: a `data:` URL or a `base64://` payload (an adapter
 * convention that the legacy mapper normalizes to `kind: 'url'`). History never stores these.
 */
export function isInlineMediaValue(value: string): boolean {
  const head = value.trimStart().slice(0, 16).toLowerCase();
  return head.startsWith('data:') || head.startsWith('base64://');
}

/** Inline media: `kind: 'base64'`, or a value that {@link isInlineMediaValue} recognizes. */
export function isInlineMediaRef(media: MediaRef): boolean {
  return String(media.kind).toLowerCase() === 'base64' || isInlineMediaValue(media.value);
}

/**
 * A plain public http(s) URL: no credentials, and a host that is not local — `localhost`,
 * `*.localhost`, `*.local`, `*.internal`, a single-label name, loopback / private / link-local /
 * unspecified IPv4 (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 0/8) or IPv6 (`::1`, `::`,
 * fc00::/7, fe80::/10, IPv4-mapped). What history may keep as a link.
 */
export function isPublicHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return false;
  return isPublicHost(url.hostname);
}

function isPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, '');
  if (!host) return false;
  if (host.startsWith('[')) return isPublicIpv6(host.slice(1, -1));
  if (host === 'localhost' || ['.localhost', '.local', '.internal'].some(suffix => host.endsWith(suffix))) return false;
  const octets = host.split('.');
  if (octets.length === 4 && octets.every(part => /^\d{1,3}$/u.test(part))) {
    const [a, b] = octets.map(Number) as [number, number];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
  }
  return octets.length > 1;
}

function isPublicIpv6(address: string): boolean {
  const value = address.toLowerCase();
  if (value === '::1' || value === '::' || value.startsWith('::ffff:')) return false;
  const first = Number.parseInt(value.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10
  return true;
}

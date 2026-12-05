/**
 * #1250 sandbox-history-image-as-raw: the one allowlist that decides what of an outbound segment
 * may become conversation history (the delivery snapshot and the conversation fallback both use it).
 *
 * - No segment keeps `platform`.
 * - Strict types keep only their own fields, each only with the right type: text `text`; mention
 *   `target` / `name`; reply `message_id`; face `id` / `name`; dice / rps `result`; share a public
 *   http(s) `url`, `title`, `description`; forward `forward_id` / `title` (never its entries).
 * - Media (image / audio / video / file, and the `record` / `voice` aliases) keeps a public http(s)
 *   link (kind compared case-insensitively) plus `alt`, `name` (basename only) and `duration`; inline
 *   bytes, host paths, `file:` URLs, credentialed URLs and platform tokens are dropped, the segment
 *   stays without media.
 * - Titles, descriptions, `alt` and `name` that carry an inline prefix (`data:`, `base64://`, `file:`)
 *   are dropped.
 * - Core extensions (keyboard, markdown, card, …) keep their data only when it passes
 *   {@link carriesLocalOrInlineContent}; namespaced extensions never project.
 *
 * Text bodies are kept as sent: what the bot sent as words is what the user saw.
 */
import type { Segment } from './types.js';
import { isInlineMediaValue, isPublicHttpUrl } from './media.js';

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'file', 'record', 'voice']);
const STRICT_TYPES = new Set(['text', 'mention', 'reply', 'face', 'dice', 'rps', 'share', 'forward']);
const MAX_DEPTH = 16;

export interface HistoryProjectionOptions {
  /** The segment came from a `raw()` payload: only strict and media types project. */
  readonly raw?: boolean;
}

/** The history form of `segment`, or `undefined` when nothing of it may be stored. */
export function projectHistorySegment(segment: Segment, options: HistoryProjectionOptions = {}): Segment | undefined {
  const type = segment.type;
  const data: Readonly<Record<string, unknown>> = isPlainRecord(segment.data) ? segment.data : {};
  if (MEDIA_TYPES.has(type)) {
    // Kinds compare case-insensitively, so a loosely shaped ref is read as well (never kept as is).
    const media = isPlainRecord(data.media) ? data.media : undefined;
    const kind = typeof media?.kind === 'string' ? media.kind.toLowerCase() : '';
    const value = media?.value;
    const link = kind === 'url' && typeof value === 'string' && !isInlineMediaValue(value) && isPublicHttpUrl(value)
      ? { media: Object.freeze({ kind: 'url', value }) } : {};
    const name = safeText(data.name);
    return freeze(type, {
      ...pick('alt', safeText(data.alt)),
      ...pick('name', name === undefined ? undefined : basename(name)),
      ...(typeof data.duration === 'number' && Number.isFinite(data.duration) ? { duration: data.duration } : {}),
      ...link,
    });
  }
  if (STRICT_TYPES.has(type)) {
    switch (type) {
      case 'text': return freeze(type, pick('text', typeof data.text === 'string' ? data.text : undefined));
      case 'mention': return freeze(type, { ...pick('target', str(data.target)), ...pick('name', str(data.name)) });
      case 'reply': return freeze(type, pick('message_id', str(data.message_id)));
      case 'face': return freeze(type, { ...(typeof data.id === 'string' || (typeof data.id === 'number' && Number.isFinite(data.id)) ? { id: data.id } : {}),
        ...pick('name', str(data.name)) });
      case 'dice': case 'rps': return freeze(type, typeof data.result === 'number' && Number.isFinite(data.result) ? { result: data.result } : {});
      case 'share': return freeze(type, { ...(isPublicHttpUrl(data.url) ? { url: data.url } : {}),
        ...pick('title', safeText(data.title)), ...pick('description', safeText(data.description)) });
      default: return freeze(type, { ...pick('forward_id', str(data.forward_id)), ...pick('title', safeText(data.title)) });
    }
  }
  if (options.raw || type.includes(':') || carriesLocalOrInlineContent(data)) return undefined;
  try {
    return Object.freeze({ type, data: structuredClone(data) }) as Segment;
  } catch {
    return undefined;
  }
}

const INLINE_MARKERS = ['data:', 'data%3a', 'base64://', 'base64%3a%2f%2f', 'file:', 'file%3a'];

/** Contains `data:`, `base64://` or `file:` (case-insensitive, whitespace ignored, also percent-encoded). */
export function containsInlineOrFileReference(value: string): boolean {
  const normalized = value.replace(/\s+/gu, '').toLowerCase();
  return INLINE_MARKERS.some(marker => normalized.includes(marker));
}

/** Markdown inline link / image targets, reference definitions, and HTML `src` / `href` values. */
const LINK_TARGETS = /\]\(\s*<?\s*([^)\s>]*)|\b(?:src|href)\s*=\s*["']?\s*([^"'\s>]*)|^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*<?([^\s>]*)/gimu;
/** Every `scheme://…` token inside a string. */
const SCHEME_TOKENS = /[a-z][a-z0-9+.-]*:\/\/[^\s)"'<>\]]*/giu;
/** Host paths: `./`, `../`, `~`, a backslash (UNC), a drive (`C:\`, `C:/`), or `/` with a second segment. */
const PATH_LIKE = /^(?:\.{1,2}[\\/]|~|\\|[a-z]:[\\/]|[\\/][^\s\\/]*[\\/])/iu;
/** Unmarked bytes: a long run of nothing but base64 characters (whitespace and `=` allowed). */
const UNMARKED_BASE64 = /^[A-Za-z0-9+/=\s]+$/u;
const UNMARKED_BASE64_MIN = 256;
const LOCAL_KEY_PARTS = ['path', 'file', 'base64'];

/**
 * Whether Core extension data could carry bytes, a host file or a non-public address (a value-shape
 * allowlist): every string that looks like an address or a path must be a public http(s) URL —
 * any `scheme://` token, a path-like string, Markdown inline links and reference definitions, HTML
 * `src` / `href`; no string may carry `data:`, `file:` or `base64://`, or be a long unmarked base64
 * run; no key may mention `path`, `file` or `base64` (case-insensitive) or carry an inline prefix; an
 * object `kind` must be `url` with a public http(s) value; no Buffer (live or JSON), non-plain
 * object, or nesting deeper than any real segment.
 */
export function carriesLocalOrInlineContent(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return true;
  if (typeof value === 'string') return isUnsafeString(value);
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(item => carriesLocalOrInlineContent(item, depth + 1));
  if (!isPlainRecord(value)) return true;
  if (value.type === 'Buffer' && Array.isArray(value.data)) return true;
  if (Object.hasOwn(value, 'kind')) {
    const kind = typeof value.kind === 'string' ? value.kind.toLowerCase() : '';
    if (kind !== 'url' || !isPublicHttpUrl(value.value)) return true;
  }
  for (const [key, item] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (LOCAL_KEY_PARTS.some(part => lower.includes(part)) || containsInlineOrFileReference(key)) return true;
    if (carriesLocalOrInlineContent(item, depth + 1)) return true;
  }
  return false;
}

function isUnsafeString(value: string): boolean {
  if (containsInlineOrFileReference(value)) return true;
  if (value.length >= UNMARKED_BASE64_MIN && UNMARKED_BASE64.test(value)) return true;
  if (PATH_LIKE.test(value.trim())) return true;
  for (const match of value.matchAll(SCHEME_TOKENS)) if (!isPublicHttpUrl(match[0])) return true;
  for (const match of value.matchAll(LINK_TARGETS)) {
    if (!isPublicHttpUrl(match[1] ?? match[2] ?? match[3] ?? '')) return true;
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const str = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const safeText = (value: unknown): string | undefined => typeof value === 'string' && !containsInlineOrFileReference(value) ? value : undefined;
const pick = (key: string, value: unknown): Record<string, unknown> => value === undefined ? {} : { [key]: value };
const basename = (value: string): string => value.split(/[\\/]/u).filter(Boolean).at(-1) ?? '';
const freeze = (type: string, data: Record<string, unknown>): Segment => Object.freeze({ type, data: Object.freeze(data) }) as unknown as Segment;

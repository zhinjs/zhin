import { untrustedContent, type SendContent } from '@zhin.js/core';

/** Array nesting a Console send body may use (the composer sends one flat list). */
const MAX_CONSOLE_CONTENT_DEPTH = 8;

/**
 * Media policy for operator-typed Console sends: http(s) / bounded inline media and platform file
 * tokens only. A Console principal with send permission must not name a host file, run outbound
 * template paths, or reach Component / raw payload rendering.
 */
const CONSOLE_SEND_TRUST = Object.freeze({ source: 'console:send' });

/**
 * Segment types an operator may send from the Console (the composer's text / mention / face / media).
 * Container and platform-extension types (`node`, `forward`, `json`, `xml`, …) are refused: adapters
 * may pass them through and the platform may decode a nested string (e.g. CQ code) as content.
 */
const CONSOLE_SEGMENT_TYPES: ReadonlySet<string> = new Set([
  'text', 'at', 'mention', 'face', 'image', 'video', 'audio', 'record', 'file',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A canonical Segment from JSON: no `$content` / `$jsx` brand, an allowed type and an object `data`. */
function isWireSegment(value: unknown): boolean {
  return isPlainRecord(value)
    && !('$content' in value)
    && !('$jsx' in value)
    && typeof value.type === 'string'
    && CONSOLE_SEGMENT_TYPES.has(value.type)
    && isPlainRecord(value.data);
}

function isWireContent(value: unknown, depth: number): boolean {
  if (typeof value === 'string') return true;
  if (Array.isArray(value)) {
    if (depth >= MAX_CONSOLE_CONTENT_DEPTH) return false;
    return value.every((item) => isWireContent(item, depth + 1));
  }
  return isWireSegment(value);
}

/**
 * Turn the `content` of a Console send request (HTTP `POST /message/send`, RPC `endpoint.send_message`)
 * into SendContent: only strings and canonical Segments of the Console types (optionally nested in
 * arrays) are accepted,
 * and the result is marked {@link untrustedContent} so the renderer applies the untrusted-source media
 * policy and skips template compilation. Brand-shaped objects (`zhin.raw-content/1`, component calls,
 * forged JSX elements) are refused. Returns `undefined` for anything else.
 */
export function consoleSendContent(content: unknown): SendContent | undefined {
  if (content === undefined || content === null || content === '') return undefined;
  if (Array.isArray(content) && content.length === 0) return undefined;
  if (!isWireContent(content, 0)) return undefined;
  return untrustedContent(content as SendContent, CONSOLE_SEND_TRUST);
}

export const CONSOLE_SEND_CONTENT_ERROR = 'content 只能是字符串或消息段（{ type, data }，type 为 text / at / mention / face / image / video / audio / record / file）数组';

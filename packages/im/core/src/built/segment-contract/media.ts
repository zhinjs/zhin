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

/** A plain public http(s) URL without credentials (what history may keep as a media link). */
export function isPublicHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Step-down delivery of segments an endpoint cannot send (SSOT).
 *
 * An endpoint lists the catalog types it has no form for (`segments.unsupported`, or a type its
 * `segments.supported` leaves out). Instead of refusing the whole message or showing `[card]`,
 * Core replaces each such segment with the closest form the endpoint does take:
 *
 * - music share → cover image + 「🎵 title - artist」 + link; other shares and cards → cover image + text;
 * - video / voice → file → text with the link;
 * - picture / file → text with the link;
 * - mention / face / dice / rps / forward / link / qrcode / tts → readable text;
 * - reply reference → dropped (the reply itself still goes out).
 *
 * Markdown, HTML and keyboards are not handled here: their own policies degrade them earlier.
 */
import { segmentFallbackText, type SegmentFallbackTextOptions } from './fallback-text.js';
import { isMediaRef } from './validate.js';
import type { Segment } from './types.js';

/** Types never degraded here: always deliverable, or degraded by their own policy. */
const OWN_POLICY_TYPES: ReadonlySet<string> = new Set(['text', 'markdown', 'html', 'keyboard']);
/** Types whose replacement text reads as part of the sentence instead of its own paragraph. */
const INLINE_TYPES: ReadonlySet<string> = new Set(['mention', 'at', 'face', 'emoji', 'dice', 'rps']);

export interface DegradeSegmentsOptions extends SegmentFallbackTextOptions {
  /** Whether the endpoint sends this segment type as is. */
  readonly canSend: (type: string) => boolean;
  /** Only these types are degraded; others (platform extensions) are left for the caller to judge. */
  readonly degradable: (type: string) => boolean;
}

export interface DegradedSegments {
  readonly segments: Segment[];
  /** At least one segment was replaced or dropped. */
  readonly degraded: boolean;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function httpUrl(value: unknown): string {
  const text = str(value);
  return /^https?:\/\//iu.test(text) ? text : '';
}

function coverImage(url: string, alt: string): Segment {
  return { type: 'image', data: { media: { kind: 'url', value: url }, ...(alt ? { alt } : {}) } } as Segment;
}

type Piece = { readonly segment: Segment; readonly block: boolean };

/** One segment → its closest deliverable form (possibly nothing). */
function degradeOne(segment: Segment, options: DegradeSegmentsOptions): Piece[] {
  const data: Record<string, unknown> = segment.data && typeof segment.data === 'object' ? segment.data : {};
  const text = (value: string, block = !INLINE_TYPES.has(segment.type)): Piece[] =>
    value ? [{ segment: { type: 'text', data: { text: value } } as Segment, block }] : [];
  switch (segment.type) {
    case 'reply':
      return [];
    case 'audio':
    case 'record':
    case 'voice':
    case 'video': {
      if (options.canSend('file') && isMediaRef(data.media)) {
        const kind = segment.type === 'video' ? 'video' : 'audio';
        const name = str(data.name) || str(data.media.file_name) || str(data.alt) || kind;
        return [{ segment: { type: 'file', data: { media: data.media, name } } as Segment, block: true }];
      }
      return text(segmentFallbackText(segment, options));
    }
    case 'share':
    case 'card': {
      const cover = httpUrl(data.image) || httpUrl(data.imageUrl) || httpUrl(data.cover);
      const title = str(data.title);
      const body = segmentFallbackText(segment, options);
      return [
        ...(cover && options.canSend('image') ? [{ segment: coverImage(cover, title), block: true }] : []),
        ...text(body, true),
      ];
    }
    default:
      return text(segmentFallbackText(segment, options));
  }
}

/**
 * Replace every degradable segment the endpoint cannot send with its closest deliverable form.
 * Neighbouring text is merged, and degraded blocks (a card, a forward) start on their own line.
 */
export function degradeUnsupportedSegments(segments: readonly Segment[], options: DegradeSegmentsOptions): DegradedSegments {
  const pieces: Piece[] = [];
  let degraded = false;
  for (const segment of segments) {
    const type = segment.type;
    if (OWN_POLICY_TYPES.has(type) || options.canSend(type) || !options.degradable(type)) {
      pieces.push({ segment, block: false });
      continue;
    }
    degraded = true;
    pieces.push(...degradeOne(segment, options));
  }
  if (!degraded) return { segments: [...segments], degraded };
  const out: Segment[] = [];
  let previousBlock = false;
  for (const { segment, block } of pieces) {
    const last = out[out.length - 1];
    if (segment.type === 'text' && last?.type === 'text') {
      const before = String((last.data as { text?: unknown }).text ?? '');
      const after = String((segment.data as { text?: unknown }).text ?? '');
      const breakLine = (block || previousBlock) && before && after && !before.endsWith('\n') && !after.startsWith('\n');
      out[out.length - 1] = { type: 'text', data: { text: `${before}${breakLine ? '\n' : ''}${after}` } } as Segment;
    } else {
      out.push(segment);
    }
    previousBlock = block;
  }
  return { segments: out, degraded };
}

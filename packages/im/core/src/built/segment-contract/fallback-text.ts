/**
 * Readable text a platform shows in place of a segment it cannot send (SSOT).
 *
 * Unlike {@link formatSegmentPreview} (a compact log preview), this is what the recipient reads:
 * a share or card keeps its title, body and link, a picture keeps its address, a dice keeps its
 * roll. Core uses it when an endpoint's `segments.supported` leaves a catalog type out; adapter
 * encoders use it for a segment their platform has no form for, instead of `[type]` or a refusal.
 */
import { htmlToFallbackText } from '../html-to-text.js';
import { markdownToPlainText } from '../rich-segments/markdown-to-text.js';
import { readMentionName, readMentionTarget } from './mention.js';
import { isMediaRef } from './validate.js';
import type { SegmentBase } from './types.js';

type Labels = Readonly<Record<
  'image' | 'audio' | 'video' | 'file' | 'face' | 'card' | 'forward' | 'mentionAll',
  string
>>;

const ZH: Labels = {
  image: '图片', audio: '语音', video: '视频', file: '文件', face: '表情', card: '卡片', forward: '聊天记录', mentionAll: '全体成员',
};
const EN: Labels = {
  image: 'Image', audio: 'Voice', video: 'Video', file: 'File', face: 'Sticker', card: 'Card', forward: 'Chat history', mentionAll: 'all',
};

/** Rock / scissors / paper as the dice-like `rps` result 1–3 (QQ order). */
const RPS = ['✊', '✌️', '✋'] as const;
const DICE = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'] as const;
const MAX_FORWARD_LINES = 20;

export interface SegmentFallbackTextOptions {
  /** `en…` → English labels; anything else → Chinese (the project default). */
  readonly locale?: string;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

/** Only addresses a reader can open; base64 bodies and local paths are never printed. */
function readableUrl(value: unknown): string {
  const text = str(value);
  return /^https?:\/\//iu.test(text) ? text : '';
}

function lines(...parts: readonly string[]): string {
  const out: string[] = [];
  for (const part of parts) if (part && !out.includes(part)) out.push(part);
  return out.join('\n');
}

function mediaText(type: 'image' | 'audio' | 'video' | 'file', data: Record<string, unknown>, labels: Labels): string {
  const media = isMediaRef(data.media) ? data.media : undefined;
  const url = media?.kind === 'url' ? readableUrl(media.value) : readableUrl(data.url);
  const name = str(data.alt) || str(data.name) || str(media?.file_name);
  const label = `[${labels[type]}${name ? `: ${name}` : ''}]`;
  return url ? `${label} ${url}` : label;
}

function fieldLines(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  return fields.flatMap((field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return [];
    const record = field as Record<string, unknown>;
    const label = str(record.label) || str(record.name) || str(record.key);
    const value = str(record.value);
    if (label && value) return [`${label}: ${value}`];
    return label || value ? [label || value] : [];
  });
}

function buttonLinks(buttons: unknown): string[] {
  if (!Array.isArray(buttons)) return [];
  return buttons.flatMap((button) => {
    if (!button || typeof button !== 'object') return [];
    const record = button as Record<string, unknown>;
    const url = readableUrl(record.url);
    if (!url) return [];
    const label = str(record.text) || str(record.label);
    return [label ? `${label}: ${url}` : url];
  });
}

function forwardText(data: Record<string, unknown>, labels: Labels, options: SegmentFallbackTextOptions): string {
  const title = str(data.title) || labels.forward;
  const messages = Array.isArray(data.messages) ? data.messages : [];
  const body = messages.slice(0, MAX_FORWARD_LINES).flatMap((message) => {
    const record = message && typeof message === 'object' && !Array.isArray(message) ? message as Record<string, unknown> : undefined;
    // A forward node is either a bare segment list or `{ name|nickname, content|message }`.
    const content = Array.isArray(message) ? message : record ? (record.content ?? record.message) : undefined;
    const text = Array.isArray(content) ? segmentsFallbackText(content, options).replace(/\s*\n\s*/gu, ' ').trim()
      : str(content);
    if (!text) return [];
    const sender = record ? str(record.name) || str(record.nickname) : '';
    return [sender ? `${sender}: ${text}` : text];
  });
  if (messages.length > MAX_FORWARD_LINES) body.push('…');
  return lines(`[${title}]`, ...body);
}

/**
 * One segment → the text a reader sees instead. `''` = nothing worth showing (a reply reference,
 * an empty segment); the caller drops it.
 */
export function segmentFallbackText(segment: SegmentBase | string, options: SegmentFallbackTextOptions = {}): string {
  if (typeof segment === 'string') return segment;
  const labels = options.locale?.toLowerCase().startsWith('en') ? EN : ZH;
  const data: Record<string, unknown> = segment.data && typeof segment.data === 'object' ? segment.data : {};
  switch (segment.type) {
    case 'text':
      return typeof data.text === 'string' ? data.text : '';
    case 'mention':
    case 'at': {
      const target = readMentionTarget(data);
      if (target === 'all') return `@${labels.mentionAll} `;
      const name = readMentionName(data) || target;
      return name ? `@${name} ` : '';
    }
    case 'reply':
    case 'quote':
      return '';
    case 'image':
    case 'audio':
    case 'video':
    case 'file':
      return mediaText(segment.type, data, labels);
    case 'record':
    case 'voice':
      return mediaText('audio', data, labels);
    case 'face':
    case 'emoji': {
      const name = str(data.name) || str(data.text);
      if (!name) return `[${labels.face}]`;
      return name.startsWith('[') && name.endsWith(']') ? name : `[${name}]`;
    }
    case 'dice': {
      const result = Number(data.result);
      return Number.isInteger(result) && result >= 1 && result <= 6 ? `🎲 ${DICE[result - 1]} ${result}` : '🎲';
    }
    case 'rps': {
      const result = Number(data.result);
      return Number.isInteger(result) && result >= 1 && result <= 3 ? RPS[result - 1]! : '✊✌️✋';
    }
    case 'link': {
      const url = readableUrl(data.url ?? data.href);
      const text = str(data.text) || str(data.title);
      if (url && text && text !== url) return `${text} ${url}`;
      return url || text;
    }
    case 'share': {
      const title = str(data.title);
      const artist = str(data.artist);
      const description = str(data.description) || str(data.content);
      // A music share (it names a song file, artist or music platform) reads 「🎵 song - artist」.
      const music = Boolean(str(data.audio) || str(data.platform) || artist);
      const head = title && artist ? `${title} - ${artist}` : title;
      return lines(
        music && head ? `🎵 ${head}` : head,
        description === artist ? '' : description,
        readableUrl(data.url) || (music ? readableUrl(data.audio) : ''),
      );
    }
    case 'card': {
      const title = str(data.title) || str(data.name) || str(data.heading);
      const text = lines(
        title,
        str(data.subtitle),
        str(data.description) || str(data.summary) || str(data.content),
        ...fieldLines(data.fields),
        readableUrl(data.url),
        ...buttonLinks(data.buttons),
        str(data.source),
      );
      return text || `[${labels.card}]`;
    }
    case 'forward':
    case 'node':
      return forwardText(data, labels, options);
    case 'markdown':
    case 'md':
      return markdownToPlainText(str(data.content) || str(data.text));
    case 'html':
      return str(data.text) || (typeof data.html === 'string' ? htmlToFallbackText(data.html) : '');
    case 'qrcode':
    case 'tts':
      return str(data.text);
    default:
      return str(data.text) || str(data.content) || str(data.title);
  }
}

/** A segment list → one readable text (adjacent segments joined, blank results dropped). */
export function segmentsFallbackText(segments: readonly unknown[], options: SegmentFallbackTextOptions = {}): string {
  let out = '';
  for (const item of segments) {
    if (typeof item === 'string') { out += item; continue; }
    if (!item || typeof item !== 'object' || typeof (item as { type?: unknown }).type !== 'string') continue;
    const text = segmentFallbackText(item as SegmentBase, options);
    if (!text) continue;
    // Block-like segments start on their own line; inline ones (text, mention, face) run on.
    const inline = ['text', 'mention', 'at', 'face', 'emoji', 'rps', 'dice'].includes((item as SegmentBase).type);
    out += !inline && out && !out.endsWith('\n') ? `\n${text}` : text;
  }
  return out.trim();
}

import { redactChatIdentityBindText } from '@zhin.js/kernel';
import type { ForwardEntry, Segment } from '@zhin.js/im-contract';

/** Maximum character length of an inline raster `data:image/` URL echoed to Console. */
export const MAX_SAFE_DATA_IMAGE_CHARS = 2 * 1024 * 1024;

/** Maximum character length of an inline `data:audio/` URL echoed to Console. */
export const MAX_SAFE_DATA_AUDIO_CHARS = 2 * 1024 * 1024;

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);base64,[A-Za-z0-9+/=\s]+$/iu;
const SAFE_DATA_AUDIO_RE = /^data:audio\/(?:webm|ogg|mpeg|mp3|mp4|m4a|x-m4a|aac|wav|wave|x-wav|flac|amr|silk)(?:;[a-z0-9.+-]+=[a-z0-9.+_-]+)*;base64,[A-Za-z0-9+/=\s]+$/iu;

const MAX_REPLY_SENDER_NAME_CHARS = 80;
const MAX_REPLY_SUMMARY_CHARS = 200;

export function isPublicHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isSafeDataImageUrl(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= MAX_SAFE_DATA_IMAGE_CHARS
    && SAFE_DATA_IMAGE_RE.test(value);
}

export function isSafeDataAudioUrl(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= MAX_SAFE_DATA_AUDIO_CHARS
    && SAFE_DATA_AUDIO_RE.test(value);
}

/**
 * Project a canonical segment into a browser-Console-safe shape.
 * Never exposes local filesystem paths (`path` / `file://`), raw `base64` blobs,
 * platform payloads, credentialed URLs, or arbitrary segment properties.
 * Allows public `http(s)` media URLs and bounded raster `data:image/` URLs on `image` segments.
 */
export function projectConsoleSegment(segment: Segment): Segment {
  const data: Readonly<Record<string, unknown>> = segment.data && typeof segment.data === 'object'
    ? segment.data
    : {};
  const strings = (...keys: string[]) => Object.fromEntries(
    keys.flatMap(key => typeof data[key] === 'string' ? [[key, data[key]]] : []),
  );
  switch (segment.type) {
    // #1250 sandbox-transcript-shared-bind-code: records written before Core hid bind codes are hidden on replay.
    case 'text':
      return { type: 'text', data: typeof data.text === 'string' ? { text: redactChatIdentityBindText(data.text) } : {} };
    case 'markdown':
      return { type: 'markdown', data: strings('content', 'text') };
    case 'tts':
      return { type: 'tts', data: strings('text') };
    case 'mention':
      return { type: 'mention', data: strings('target', 'name') };
    case 'at':
      return { type: 'at', data: strings('target', 'name', 'id') };
    case 'reply': {
      const senderName = typeof data.senderName === 'string' && data.senderName.trim()
        ? redactChatIdentityBindText(data.senderName.trim()).slice(0, MAX_REPLY_SENDER_NAME_CHARS)
        : undefined;
      const summary = typeof data.summary === 'string' && data.summary.trim()
        ? redactChatIdentityBindText(data.summary.trim()).slice(0, MAX_REPLY_SUMMARY_CHARS)
        : undefined;
      return {
        type: 'reply',
        data: {
          ...strings('message_id'),
          ...(senderName ? { senderName } : {}),
          ...(summary ? { summary } : {}),
        },
      };
    }
    case 'face':
      return {
        type: 'face',
        data: {
          ...strings('name', 'text'),
          ...(['string', 'number'].includes(typeof data.id) ? { id: data.id } : {}),
        },
      };
    case 'dice':
    case 'rps':
      return { type: segment.type, data: typeof data.result === 'number' ? { result: data.result } : {} };
    case 'forward':
      return {
        type: 'forward',
        data: {
          ...strings('forward_id', 'title'),
          ...(Array.isArray(data.entries)
            ? {
                entries: (data.entries as readonly ForwardEntry[]).map(entry => ({
                  ...(entry.actor
                    ? {
                        actor: {
                          id: entry.actor.id,
                          ...(entry.actor.displayName === undefined ? {} : { displayName: entry.actor.displayName }),
                        },
                      }
                    : {}),
                  ...(entry.timestamp === undefined ? {} : { timestamp: entry.timestamp }),
                  segments: entry.segments.map(projectConsoleSegment),
                })),
              }
            : {}),
        },
      };
    case 'share':
      return {
        type: 'share',
        data: {
          ...strings('title', 'description', 'content', 'artist', 'platform', 'source'),
          ...(isPublicHttpUrl(data.url) ? { url: data.url } : {}),
          ...(isPublicHttpUrl(data.image) ? { image: data.image } : {}),
          ...(isPublicHttpUrl(data.audio) ? { audio: data.audio } : {}),
        },
      };
    case 'link':
      return {
        type: 'link',
        data: {
          ...strings('text', 'title'),
          ...(isPublicHttpUrl(data.url) ? { url: data.url } : {}),
        },
      };
    case 'card': {
      const fields = Array.isArray(data.fields)
        ? data.fields
            .filter((field): field is Record<string, unknown> => Boolean(field && typeof field === 'object' && !Array.isArray(field)))
            .map(field => Object.fromEntries(
              ['label', 'name', 'key', 'value'].flatMap(k => typeof field[k] === 'string' ? [[k, field[k]]] : []),
            ))
        : undefined;
      return {
        type: 'card',
        data: {
          ...strings('title', 'subtitle', 'description', 'summary', 'source'),
          ...(isPublicHttpUrl(data.url) ? { url: data.url } : {}),
          ...(isPublicHttpUrl(data.image) ? { image: data.image } : {}),
          ...(fields && fields.length > 0 ? { fields } : {}),
        },
      };
    }
    case 'image':
    case 'audio':
    case 'record':
    case 'video':
    case 'file': {
      const media = data.media as { kind?: unknown; value?: unknown } | undefined;
      const isAllowedMediaUrl = (value: unknown): value is string =>
        isPublicHttpUrl(value)
        || (segment.type === 'image' && isSafeDataImageUrl(value))
        || ((segment.type === 'audio' || segment.type === 'record') && isSafeDataAudioUrl(value));
      const mediaUrl = media?.kind === 'url'
        ? (isAllowedMediaUrl(media.value) ? media.value : undefined)
        : (!media && typeof data.url === 'string'
            ? (isAllowedMediaUrl(data.url) ? data.url : undefined)
            : undefined);
      const rawName = typeof data.name === 'string' ? data.name.split(/[\\/]/u).filter(Boolean).at(-1) : undefined;
      return {
        type: segment.type,
        data: {
          ...(typeof data.alt === 'string' ? { alt: data.alt } : {}),
          ...(rawName ? { name: rawName } : {}),
          ...(typeof data.duration === 'number' ? { duration: data.duration } : {}),
          ...(mediaUrl ? { media: { kind: 'url', value: mediaUrl } } : {}),
        },
      };
    }
    default:
      return { type: segment.type, data: {} };
  }
}

export function sanitizeConsoleSegments(segments: readonly Segment[] | undefined): Segment[] | undefined {
  if (!segments || segments.length === 0) return undefined;
  return segments.map(projectConsoleSegment);
}

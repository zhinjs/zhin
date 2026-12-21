import { conversationRefKey, type ConversationRef } from 'zhin.js';
import type { Segment } from '@zhin.js/core/runtime';
import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';
import { DEFAULT_REPEATER_CONFIG } from './config.js';
import type { RepeaterConfig } from './config.js';
export { DEFAULT_REPEATER_CONFIG } from './config.js';
export type { RepeaterConfig } from './config.js';

export interface RepeaterInboundFields {
  readonly conversation: ConversationRef;
  readonly content: string;
  readonly segments?: readonly Segment[];
  readonly sender?: { readonly id: string; readonly name?: string } | string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Repeater state belongs to the exact incoming conversation, including its account and thread. */
export function resolveGroupId(message: RepeaterInboundFields): string | null {
  return message.conversation.kind === 'private' ? null : conversationRefKey(message.conversation);
}

interface RepeatState {
  fingerprint: string;
  content: string;
  segments?: readonly Segment[];
  users: Set<string>;
  repeated: boolean;
  lastTime: number;
}

export type RepeaterTickResult =
  | { readonly action: 'next' }
  | { readonly action: 'repeat'; readonly content: string; readonly segments?: readonly Segment[] };

const MAX_REPEATABLE_SEGMENTS = 10;
const HEX_MD5_RE = /^([a-f\d]{32})(?:[._-]|$)/i;
const PLACEHOLDER_TAG_RE = /^\[[^[\]\r\n]{1,24}\]$/;
const VOLATILE_IMAGE_QUERY_KEYS = new Set(['rkey', 'spec', 'term', 't', 'ts', 'timestamp', 'sign', 'sig', 'token', 'expires']);

interface NormalizedRepeatablePayload {
  readonly fingerprint: string;
  readonly content: string;
  readonly segments?: readonly Segment[];
}

function normalizeImageIdentity(data: Record<string, unknown>): { readonly key: string; readonly segment: Segment } | null {
  const rawMedia = data.media;
  const media = rawMedia && typeof rawMedia === 'object' && !Array.isArray(rawMedia)
    ? rawMedia as Record<string, unknown>
    : undefined;
  const kind = typeof media?.kind === 'string' ? media.kind : undefined;
  const mediaValue = typeof media?.value === 'string' ? media.value.trim() : '';
  const fallbackUrl = typeof data.url === 'string' ? data.url.trim() : '';
  const fallbackFile = typeof data.file === 'string' ? data.file.trim() : '';

  if (data.flash === true) return null;

  let key = '';
  const explicitMd5 = typeof data.md5 === 'string' ? data.md5.trim().toLowerCase() : '';
  if (/^[a-f\d]{32}$/i.test(explicitMd5)) {
    key = `md5:${explicitMd5}`;
  } else {
    const fileName = typeof media?.file_name === 'string' ? media.file_name.trim() : fallbackFile;
    const md5Match = HEX_MD5_RE.exec(fileName);
    if (md5Match?.[1]) {
      key = `md5:${md5Match[1].toLowerCase()}`;
    } else if (kind === 'url' && mediaValue) {
      key = `url:${canonicalizeImageUrl(mediaValue)}`;
    } else if (!kind && fallbackUrl) {
      key = `url:${canonicalizeImageUrl(fallbackUrl)}`;
    } else if (kind && mediaValue) {
      key = mediaValue.length <= 256
        ? `${kind}:${mediaValue}`
        : `${kind}:len=${mediaValue.length}:${mediaValue.slice(0, 48)}:${mediaValue.slice(-48)}`;
    } else if (fallbackFile) {
      key = `file:${fallbackFile}`;
    }
  }

  if (!key) return null;

  if (kind && mediaValue) {
    const mimeType = typeof media?.mime_type === 'string' && media.mime_type ? media.mime_type : undefined;
    const fileName = typeof media?.file_name === 'string' && media.file_name ? media.file_name : undefined;
    return {
      key,
      segment: {
        type: 'image',
        data: {
          media: {
            kind,
            value: mediaValue,
            ...(mimeType ? { mime_type: mimeType } : {}),
            ...(fileName ? { file_name: fileName } : {}),
          },
        },
      } as Segment,
    };
  }
  if (fallbackUrl) {
    return {
      key,
      segment: { type: 'image', data: { media: { kind: 'url', value: fallbackUrl } } } as Segment,
    };
  }
  return null;
}

function canonicalizeImageUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    for (const key of [...parsed.searchParams.keys()]) {
      if (VOLATILE_IMAGE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return raw;
  }
}

function normalizeRepeatablePayload(
  message: RepeaterInboundFields,
  maxLength: number,
): NormalizedRepeatablePayload | null {
  const segments = message.segments;
  if (!segments || segments.length === 0) {
    const content = message.content.trim();
    if (!content || content.length > maxLength) return null;
    return { fingerprint: `t:${content}`, content };
  }

  if (segments.length > MAX_REPEATABLE_SEGMENTS) return null;

  const hasNonText = segments.some((seg) => seg.type !== 'text');
  if (!hasNonText) {
    const content = message.content.trim();
    if (!content || content.length > maxLength) return null;
    return { fingerprint: `t:${content}`, content };
  }

  const hasImage = segments.some((seg) => seg.type === 'image');
  const keys: string[] = [];
  const replySegments: Segment[] = [];
  let textLength = 0;

  for (const seg of segments) {
    const data = (seg.data && typeof seg.data === 'object' ? seg.data : {}) as Record<string, unknown>;
    if (seg.type === 'text') {
      const rawText = typeof data.text === 'string' ? data.text : '';
      const trimmed = rawText.trim();
      if (!trimmed) continue;
      // 平台（如 ICQQ bface）常在图片/动画表情旁附带占位文本（如 "[动画表情]"），不参与比对也不随图复读。
      if (hasImage && PLACEHOLDER_TAG_RE.test(trimmed)) continue;
      textLength += trimmed.length;
      if (textLength > maxLength) return null;
      keys.push(`t:${trimmed}`);
      replySegments.push({ type: 'text', data: { text: rawText } } as Segment);
      continue;
    }
    if (seg.type === 'face') {
      const id = data.id;
      if (id === undefined || id === null || id === '') return null;
      const normalizedId = typeof id === 'number' && Number.isFinite(id) ? id : String(id);
      keys.push(`f:${normalizedId}`);
      replySegments.push({ type: 'face', data: { id: normalizedId } } as Segment);
      continue;
    }
    if (seg.type === 'image') {
      const normalized = normalizeImageIdentity(data);
      if (!normalized) return null;
      keys.push(`i:${normalized.key}`);
      replySegments.push(normalized.segment);
      continue;
    }
    // 含 reply / at / audio / video / file / forward / share 等非可复读段：不误判为纯文本复读。
    return null;
  }

  if (keys.length === 0 || replySegments.length === 0) return null;
  return {
    fingerprint: `s:${keys.join('\u001f')}`,
    content: message.content.trim(),
    segments: Object.freeze(replySegments),
  };
}

export class RepeaterEngine {
  readonly #groupStates = new Map<string, RepeatState>();
  readonly #cooldownSet = new Map<string, number>();
  #totalRepeats = 0;
  #cleanupTimer?: ReturnType<typeof setInterval>;
  /** 最近一次 tick 的配置冷却，供 pruneStale 用实际配置而非默认值清理。 */
  #lastCooldown: number = DEFAULT_REPEATER_CONFIG.cooldown;

  constructor() {
    this.#cleanupTimer = setInterval(() => this.pruneStale(), 120_000);
    if (typeof this.#cleanupTimer === 'object' && 'unref' in this.#cleanupTimer) {
      this.#cleanupTimer.unref();
    }
  }

  get totalRepeats(): number {
    return this.#totalRepeats;
  }

  get activeGroups(): number {
    return this.#groupStates.size;
  }

  tick(message: RepeaterInboundFields, config: RepeaterConfig): RepeaterTickResult {
    this.#lastCooldown = config.cooldown;
    const groupId = resolveGroupId(message);
    if (!groupId) return { action: 'next' };

    const normalized = normalizeRepeatablePayload(message, config.maxLength);
    if (!normalized) {
      this.#groupStates.delete(groupId);
      return { action: 'next' };
    }

    const rawSender = message.sender;
    const senderId = typeof rawSender === 'object' ? rawSender?.id ?? '' : String(rawSender ?? '');
    if (!senderId) return { action: 'next' };

    const state = this.#groupStates.get(groupId);
    if (state && state.fingerprint === normalized.fingerprint) {
      if (state.users.has(senderId)) return { action: 'next' };
      state.users.add(senderId);
      state.lastTime = Date.now();
      if (state.users.size >= config.threshold && !state.repeated) {
        const lastCd = this.#cooldownSet.get(groupId);
        if (lastCd && Date.now() - lastCd < config.cooldown) {
          return { action: 'next' };
        }
        state.repeated = true;
        this.#cooldownSet.set(groupId, Date.now());
        this.#totalRepeats += 1;
        return {
          action: 'repeat',
          content: state.content,
          ...(state.segments ? { segments: state.segments } : {}),
        };
      }
      return { action: 'next' };
    }

    this.#groupStates.set(groupId, {
      fingerprint: normalized.fingerprint,
      content: normalized.content,
      ...(normalized.segments ? { segments: normalized.segments } : {}),
      users: new Set([senderId]),
      repeated: false,
      lastTime: Date.now(),
    });
    return { action: 'next' };
  }

  statusLines(config: RepeaterConfig, locale?: Locale): string {
    return t(locale)('status', { groups: this.activeGroups, threshold: config.threshold,
      cooldown: config.cooldown / 1000, length: config.maxLength, repeats: this.#totalRepeats });
  }

  pruneStale(now = Date.now(), expiry = 5 * 60_000, cooldown = this.#lastCooldown): void {
    for (const [key, state] of this.#groupStates) {
      if (now - state.lastTime > expiry) this.#groupStates.delete(key);
    }
    for (const [key, time] of this.#cooldownSet) {
      if (now - time > cooldown * 2) this.#cooldownSet.delete(key);
    }
  }

  dispose(): void {
    if (this.#cleanupTimer) clearInterval(this.#cleanupTimer);
    this.#cleanupTimer = undefined;
    this.#groupStates.clear();
    this.#cooldownSet.clear();
  }
}

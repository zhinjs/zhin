import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * Weixin iLink protocol helpers (no legacy Adapter/Endpoint / segment-mapper).
 * Canonicalization is owned by gateway/core before endpoint.send.
 */

import { isMediaRef, type ConversationRef, type Segment } from '@zhin.js/im-contract';
import { bodyFromItemList } from './weixin-inbound.js';
import { DEFAULT_API_BASE_URL, DEFAULT_CDN_BASE_URL } from './ilink-meta.js';
import type { WeixinMessage } from './ilink-types.js';
import {
  DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL,
  isWeixinIlinkSdkLogLevel,
  WEIXIN_ILINK_SDK_LOG_LEVELS,
  type WeixinIlinkSdkLogLevel,
} from './ilink-logger.js';

/** One expanded Weixin iLink endpoint configuration produced by AdapterIndex. */
export interface WeixinIlinkEndpointConfig extends EndpointProfileConfiguration {
  readonly id: string;
  readonly botAgent?: string;
  readonly baseUrl?: string;
  readonly cdnBaseUrl?: string;
  readonly longPollTimeoutMs?: number;
  readonly botToken?: string;
  readonly dataDir?: string;
  /** Level of weixin-ilink protocol logs (`off` / `error` / `warn` / `info` / `debug`, default `warn`). */
  readonly logLevel?: WeixinIlinkSdkLogLevel;
}

export interface ResolvedWeixinIlinkConfig {
  readonly context: 'weixin-ilink';
  readonly id: string;
  readonly botAgent?: string;
  readonly baseUrl: string;
  readonly cdnBaseUrl: string;
  readonly longPollTimeoutMs: number;
  readonly botToken?: string;
  readonly dataDir: string;
  readonly logLevel?: WeixinIlinkSdkLogLevel;
}

export interface WeixinWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export interface WeixinInboundMediaPaths {
  readonly decryptedPicPath?: string;
  readonly decryptedVideoPath?: string;
  readonly decryptedFilePath?: string;
  readonly decryptedVoicePath?: string;
}

export type WeixinMessageWithMedia = WeixinMessage & {
  readonly _media?: WeixinInboundMediaPaths;
};

const DEFAULT_LONG_POLL_TIMEOUT_MS = 35_000;

export function resolveWeixinIlinkConfig(
  config: WeixinIlinkEndpointConfig,
): ResolvedWeixinIlinkConfig {
  const id = typeof config.id === 'string' ? config.id.trim() : '';
  if (!/^[A-Za-z0-9_.-]+$/u.test(id)) {
    throw new TypeError('Weixin iLink endpoint id must use letters, numbers, dot, underscore, or hyphen');
  }
  const botToken = typeof config.botToken === 'string'
    ? config.botToken.trim() || undefined
    : undefined;
  const dataDir = config.dataDir?.trim() || 'data/weixin-ilink';
  if (config.logLevel !== undefined && !isWeixinIlinkSdkLogLevel(config.logLevel)) {
    throw new TypeError(`Weixin iLink logLevel must be one of ${WEIXIN_ILINK_SDK_LOG_LEVELS.join(', ')}`);
  }
  const logLevel = config.logLevel ?? DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL;
  // No throw here: missing botToken is resolved later by resolveCredentials()
  // (sidecar credentials file / QR login) during endpoint.start().
  return {
    context: 'weixin-ilink',
    id,
    botAgent: config.botAgent,
    baseUrl: config.baseUrl ?? DEFAULT_API_BASE_URL,
    cdnBaseUrl: config.cdnBaseUrl ?? DEFAULT_CDN_BASE_URL,
    longPollTimeoutMs: config.longPollTimeoutMs ?? DEFAULT_LONG_POLL_TIMEOUT_MS,
    botToken,
    dataDir,
    logLevel,
  };
}

/** Build inbound text for OutboundMessageService.receive (gateway owns reply routing). */
export function formatInboundContent(msg: WeixinMessageWithMedia): string {
  return bodyFromItemList(msg.item_list).trim();
}

export function weixinInboundSegments(msg: WeixinMessageWithMedia): readonly Segment[] {
  const segments: Segment[] = [];
  const text = formatInboundContent(msg);
  if (text) segments.push({ type: 'text', data: { text } });
  const media = msg._media;
  if (media?.decryptedPicPath) {
    segments.push({ type: 'image', data: { media: { kind: 'path', value: media.decryptedPicPath } } });
  } else if (media?.decryptedVideoPath) {
    segments.push({ type: 'video', data: { media: { kind: 'path', value: media.decryptedVideoPath } } });
  } else if (media?.decryptedFilePath) {
    segments.push({ type: 'file', data: { media: { kind: 'path', value: media.decryptedFilePath } } });
  } else if (media?.decryptedVoicePath) {
    segments.push({ type: 'audio', data: { media: { kind: 'path', value: media.decryptedVoicePath } } });
  }
  return Object.freeze(segments);
}

export function weixinReplyTo(msg: WeixinMessageWithMedia): Readonly<{ id: string }> | undefined {
  for (const item of msg.item_list ?? []) {
    const id = item.ref_msg?.message_item?.msg_id;
    if (id && String(id).trim()) return Object.freeze({ id: String(id).trim() });
  }
  return undefined;
}

export function inboundMessageId(msg: WeixinMessage): string {
  return String(msg.message_id ?? msg.client_id ?? msg.seq ?? Date.now());
}

/**
 * 入站归一化 → ConversationRef：个人微信无群/频道概念，全部会话都是
 * 与 `from_user_id` 的 private 会话（无 parent）。
 */
export function weixinIlinkInboundConversation(endpointKey: string, userId: string): ConversationRef {
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind: 'private',
    id: userId,
  };
}

/**
 * Wire-encode an already-rendered outbound payload into Weixin wire segments.
 * Segment canonicalization is intentionally not done here.
 */
export function formatOutboundSegments(payload: unknown): WeixinWireSegment[] {
  if (typeof payload === 'string') {
    return [{ type: 'text', data: { text: payload } }];
  }

  const items: Array<string | WeixinWireSegment> = Array.isArray(payload)
    ? payload as Array<string | WeixinWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as WeixinWireSegment]
      : [];

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    return [{ type: 'text', data: { text } }];
  }

  const segs: WeixinWireSegment[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      segs.push({ type: 'text', data: { text: item } });
      continue;
    }
    segs.push({ type: item.type, data: item.data ?? {} });
  }
  return segs.length ? segs : [{ type: 'text', data: { text: '' } }];
}

/** 物化后的媒体段（data.media kind=path）→ 本地文件路径；其余返回 undefined。 */
export function segmentLocalPath(seg: WeixinWireSegment): string | undefined {
  const media = (seg.data ?? {}).media;
  if (!isMediaRef(media) || media.kind !== 'path') return undefined;
  return media.value;
}


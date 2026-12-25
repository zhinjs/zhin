import type { TelegramMessageReactionUpdated } from './reaction.js';
import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * Telegram Bot API protocol helpers — no legacy Adapter/Endpoint / segment-mapper.
 * Canonicalization is owned by gateway/core before endpoint.send.
 */

import { EndpointDeliveryError, isMediaRef, type ConversationKind, type ConversationRef } from '@zhin.js/im';
import type { Segment } from '@zhin.js/core/runtime';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { escapeTelegramHtml, markdownToTelegramHtml } from './markdown-to-html.js';

const logger = getLogger('telegram');

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface TelegramEndpointConfig extends EndpointProfileConfiguration {
  readonly id: string;
  readonly token: string;
  /** Default true. `false` selects webhook mode (requires httpHostToken). */
  readonly polling?: boolean;
  /** Show private-chat drafts while generating; false keeps complete delivery. */
  readonly streaming?: boolean;
  readonly streamingIntervalMs?: number;
  readonly webhook?: {
    readonly domain?: string;
    readonly path?: string;
    readonly secretToken?: string;
  };
  readonly allowedUpdates?: readonly string[];
  readonly apiBaseUrl?: string;
}

export interface ResolvedTelegramConfig {
  readonly context: 'telegram';
  readonly id: string;
  readonly token: string;
  readonly mode: 'polling' | 'webhook';
  readonly allowedUpdates: readonly string[];
  readonly apiBaseUrl: string;
  readonly streaming?: boolean;
  readonly streamingIntervalMs?: number;
  readonly webhook?: {
    readonly domain: string;
    readonly path: string;
    readonly secretToken?: string;
  };
}

export interface TelegramUser {
  readonly id: number;
  readonly is_bot?: boolean;
  readonly first_name?: string;
  readonly last_name?: string;
  readonly username?: string;
}

export interface TelegramChat {
  readonly id: number;
  readonly type: 'private' | 'group' | 'supergroup' | 'channel';
  readonly title?: string;
  readonly username?: string;
}

export interface TelegramMessageEntity {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
  readonly url?: string;
  readonly user?: TelegramUser;
}

export interface TelegramPhotoSize {
  readonly file_id: string;
  readonly file_unique_id?: string;
  readonly width?: number;
  readonly height?: number;
  readonly file_size?: number;
}

export interface TelegramMessage {
  readonly message_id: number;
  readonly date: number;
  readonly chat: TelegramChat;
  readonly from?: TelegramUser;
  readonly text?: string;
  readonly caption?: string;
  readonly entities?: readonly TelegramMessageEntity[];
  readonly caption_entities?: readonly TelegramMessageEntity[];
  readonly reply_to_message?: TelegramMessage;
  readonly photo?: readonly TelegramPhotoSize[];
  readonly video?: {
    readonly file_id: string;
    readonly file_unique_id?: string;
    readonly width?: number;
    readonly height?: number;
    readonly duration?: number;
    readonly file_size?: number;
  };
  readonly audio?: {
    readonly file_id: string;
    readonly file_unique_id?: string;
    readonly duration?: number;
    readonly performer?: string;
    readonly title?: string;
    readonly file_size?: number;
  };
  readonly voice?: {
    readonly file_id: string;
    readonly file_unique_id?: string;
    readonly duration?: number;
    readonly file_size?: number;
  };
  readonly document?: {
    readonly file_id: string;
    readonly file_unique_id?: string;
    readonly file_name?: string;
    readonly mime_type?: string;
    readonly file_size?: number;
  };
  readonly sticker?: {
    readonly file_id: string;
    readonly file_unique_id?: string;
    readonly width?: number;
    readonly height?: number;
    readonly is_animated?: boolean;
    readonly is_video?: boolean;
    readonly emoji?: string;
  };
  readonly location?: {
    readonly longitude: number;
    readonly latitude: number;
  };
  /** Bot API 7.0+: where a forwarded message came from. */
  readonly forward_origin?: Readonly<Record<string, unknown>>;
  /** Legacy forward fields (before Bot API 7.0; some gateways still send them). */
  readonly forward_from?: TelegramUser;
  readonly forward_from_chat?: Readonly<Record<string, unknown>>;
  readonly forward_from_message_id?: number;
  readonly forward_sender_name?: string;
  readonly forward_date?: number;
  /** A channel post automatically forwarded into the linked discussion group. */
  readonly is_automatic_forward?: boolean;
  /** Sent through an inline bot: the text is that bot's result, not the sender's words. */
  readonly via_bot?: TelegramUser;
  /** A reply to a message from another chat or topic. */
  readonly external_reply?: Readonly<Record<string, unknown>>;
  /** The quoted part of the replied-to message. */
  readonly quote?: Readonly<Record<string, unknown>>;
}

/**
 * ADR 0067 D8: the message relays content its sender did not write — a forward (current or legacy
 * fields), an automatic channel forward, an inline-bot result, or a quote from another chat.
 * Such a message is delivered with the IM `forwarded` marker so it never counts as the sender's
 * original text.
 */
export function isTelegramRelayedMessage(msg: TelegramMessage): boolean {
  return msg.forward_origin != null
    || msg.forward_from != null
    || msg.forward_from_chat != null
    || msg.forward_from_message_id != null
    || msg.forward_sender_name != null
    || msg.forward_date != null
    || msg.is_automatic_forward === true
    || msg.via_bot != null
    || msg.external_reply != null
    || msg.quote != null;
}

export interface TelegramCallbackQuery {
  readonly id: string;
  readonly from: TelegramUser;
  readonly data?: string;
  readonly message?: TelegramMessage;
}

export interface TelegramUpdate {
  readonly update_id: number;
  readonly message?: TelegramMessage;
  readonly edited_message?: TelegramMessage;
  readonly callback_query?: TelegramCallbackQuery;
  /** A member's status changed (only delivered when `allowed_updates` lists it and the Bot is an admin). */
  readonly chat_member?: TelegramChatMemberUpdated;
  /** The Bot's own member status changed. */
  readonly my_chat_member?: TelegramChatMemberUpdated;
  /** A user changed their reactions to a message (needs `message_reaction` in `allowed_updates`; groups: Bot is an admin). */
  readonly message_reaction?: TelegramMessageReactionUpdated;
}

export interface TelegramChatMemberUpdated {
  readonly chat: TelegramChat;
  readonly from?: TelegramUser;
  readonly date?: number;
  readonly old_chat_member?: TelegramChatMember;
  readonly new_chat_member: TelegramChatMember;
}

export interface TelegramChatMember {
  readonly status: string;
  readonly user: TelegramUser;
  readonly can_restrict_members?: boolean;
  readonly can_pin_messages?: boolean;
  readonly can_delete_messages?: boolean;
  readonly can_manage_chat?: boolean;
  /** `restricted` only: whether the user is still a member of the chat. */
  readonly is_member?: boolean;
}

export interface TelegramWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export interface TelegramInlineButton {
  readonly text: string;
  readonly callback_data?: string;
  readonly url?: string;
  /** Bot API 10.3+: mutually exclusive with callback_data. */
  readonly disabled?: Record<string, never>;
}

export type TelegramOutboundAction =
  | {
    readonly method: 'sendMessage';
    readonly params: {
      readonly chat_id: number | string;
      readonly text: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
      readonly reply_markup?: { readonly inline_keyboard: TelegramInlineButton[][] };
    };
  }
  | {
    readonly method: 'sendPhoto';
    readonly params: {
      readonly chat_id: number | string;
      readonly photo: string;
      readonly caption?: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendVideo';
    readonly params: {
      readonly chat_id: number | string;
      readonly video: string;
      readonly caption?: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendAudio';
    readonly params: {
      readonly chat_id: number | string;
      readonly audio: string;
      readonly caption?: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendVoice';
    readonly params: {
      readonly chat_id: number | string;
      readonly voice: string;
      readonly caption?: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendDocument';
    readonly params: {
      readonly chat_id: number | string;
      readonly document: string;
      readonly caption?: string;
      readonly parse_mode?: 'HTML';
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendSticker';
    readonly params: {
      readonly chat_id: number | string;
      readonly sticker: string;
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendLocation';
    readonly params: {
      readonly chat_id: number | string;
      readonly latitude: number;
      readonly longitude: number;
      readonly reply_parameters?: { readonly message_id: number };
    };
  }
  | {
    readonly method: 'sendPoll';
    readonly params: {
      readonly chat_id: number | string;
      readonly question: string;
      readonly options: readonly string[];
      readonly is_anonymous: boolean;
      readonly allows_multiple_answers: boolean;
      readonly reply_parameters?: { readonly message_id: number };
    };
  };

export function resolveTelegramConfig(config: TelegramEndpointConfig): ResolvedTelegramConfig {
  const id = requiredEndpointField(config.id, 'id');
  const token = requiredEndpointField(config.token, 'token');
  const streamingIntervalMs = config.streamingIntervalMs ?? 500;
  if (!Number.isFinite(streamingIntervalMs) || streamingIntervalMs < 0) throw new TypeError('streamingIntervalMs must be a non-negative finite number');
  const polling = config.polling;
  const webhookSource = config.webhook;
  const mode: 'polling' | 'webhook' = polling === false ? 'webhook' : 'polling';
  const apiBaseUrl = (config.apiBaseUrl ?? 'https://api.telegram.org').replace(/\/$/, '');
  // chat_member / my_chat_member keep the cached sender standing fresh (ADR 0056 §1);
  // message_reaction brings reactions to the Console chat.
  const allowedUpdates = config.allowedUpdates ?? ['message', 'callback_query', 'chat_member', 'my_chat_member', 'message_reaction'];
  const webhook = mode === 'webhook'
    ? {
      domain: webhookSource?.domain ?? '',
      path: normalizeWebhookPath(webhookSource?.path ?? '/telegram/webhook'),
      secretToken: webhookSource?.secretToken,
    }
    : undefined;
  return {
    context: 'telegram',
    id,
    token,
    mode,
    allowedUpdates: [...allowedUpdates],
    apiBaseUrl,
    streaming: config.streaming !== false,
    streamingIntervalMs,
    webhook,
  };
}

function requiredEndpointField(value: unknown, field: 'id' | 'token'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Telegram endpoint requires a non-empty ${field}`);
  }
  return value.trim();
}

export function normalizeWebhookPath(path: string): string {
  const trimmed = path.trim() || '/telegram/webhook';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function buildWebhookUrl(webhook: NonNullable<ResolvedTelegramConfig['webhook']>): string {
  const domain = webhook.domain.replace(/\/$/, '');
  if (!domain) {
    throw new TypeError('Telegram webhook mode requires webhook.domain');
  }
  return `${domain}${webhook.path}`;
}


export function botApiUrl(config: Pick<ResolvedTelegramConfig, 'apiBaseUrl' | 'token'>, method: string): string {
  return `${config.apiBaseUrl}/bot${config.token}/${method}`;
}

/** Telegram chat.type → canonical 会话 kind（supergroup 即 group，无容器层级故无 parent）。 */
export function resolveTelegramChannelType(
  chatType: TelegramChat['type'],
): ConversationKind {
  if (chatType === 'private') return 'private';
  if (chatType === 'channel') return 'channel';
  return 'group';
}

/**
 * 入站归一化 → ConversationRef：Telegram 无 guild/群组容器层级，
 * kind 直取 chat.type（private/group/supergroup/channel），无 parent。
 */
export function telegramInboundConversation(
  endpointKey: string,
  chat: Pick<TelegramChat, 'id' | 'type'>,
): ConversationRef {
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind: resolveTelegramChannelType(chat.type),
    id: String(chat.id),
  };
}

export function senderDisplayName(user?: TelegramUser): string {
  if (!user) return 'Unknown';
  return user.username || user.first_name || String(user.id);
}

/** Build inbound text for OutboundMessageService.receive. */
export function formatInboundContent(msg: TelegramMessage): string {
  if (msg.text) return msg.text;
  if (msg.caption) return msg.caption;
  if (msg.sticker) {
    return msg.sticker.emoji ? `[sticker: ${msg.sticker.emoji}]` : '[sticker]';
  }
  if (msg.location) {
    return `[location: ${msg.location.latitude},${msg.location.longitude}]`;
  }
  return '';
}

export function formatCallbackContent(query: TelegramCallbackQuery): string {
  return query.data ? `[action: ${query.data}]` : '[action]';
}

/**
 * 入站消息 → canonical Segment[]；媒体只存在于 canonical 段，不重复写入文本。
 * Telegram 附件只有不透明 file_id（需 getFile 二次解析，非 URL），
 * 统一进 MediaRef kind=file；photo 取数组末尾（最大尺寸）。
 */
export function formatInboundSegments(msg: TelegramMessage): Segment[] {
  const out: Segment[] = [];
  if (msg.reply_to_message) {
    out.push({
      type: 'reply',
      data: { message_id: String(msg.reply_to_message.message_id) },
    });
  }
  const text = msg.text ?? msg.caption;
  if (text) out.push({ type: 'text', data: { text } });
  if (msg.photo?.length) {
    const largest = msg.photo[msg.photo.length - 1]!;
    out.push({
      type: 'image',
      data: { media: { kind: 'file', value: largest.file_id } },
    });
  }
  if (msg.video) {
    out.push({
      type: 'video',
      data: { media: { kind: 'file', value: msg.video.file_id } },
    });
  }
  if (msg.audio) {
    out.push({
      type: 'audio',
      data: {
        media: { kind: 'file', value: msg.audio.file_id },
        ...(msg.audio.title ? { name: msg.audio.title } : {}),
      },
    });
  }
  if (msg.voice) {
    out.push({
      type: 'voice',
      data: { media: { kind: 'file', value: msg.voice.file_id } },
    });
  }
  if (msg.document) {
    out.push({
      type: 'file',
      data: {
        media: {
          kind: 'file',
          value: msg.document.file_id,
          ...(msg.document.mime_type ? { mime_type: msg.document.mime_type } : {}),
        },
        ...(msg.document.file_name ? { name: msg.document.file_name } : {}),
      },
    });
  }
  if (msg.sticker) {
    out.push({
      type: 'image',
      data: {
        media: { kind: 'file', value: msg.sticker.file_id },
        ...(msg.sticker.emoji ? { alt: msg.sticker.emoji } : {}),
      },
    });
  }
  return out;
}

/**
 * callback_query → action 段（Wave 1 C interactive 约定：
 * {type:'action', data:{id, payload, sourceMessageId?}}），
 * 与 formatCallbackContent / metadata.payload 同源。
 */
export function formatCallbackSegments(query: TelegramCallbackQuery): Segment[] {
  return [{
    type: 'action',
    data: {
      id: query.id,
      payload: query.data ?? '',
      ...(query.message ? { sourceMessageId: String(query.message.message_id) } : {}),
    },
  }];
}

/**
 * 出站待上传媒体（base64 / 本地路径 MediaRef 物化为 multipart 附件）。
 * params 里以 `attach://<attachName>` 占位，endpoint 发送时替换为文件 part。
 */
export interface TelegramOutboundUpload {
  readonly attachName: string;
  readonly filename: string;
  readonly source:
    | { readonly kind: 'base64'; readonly data: string }
    | { readonly kind: 'path'; readonly path: string };
  readonly mimeType?: string;
}

export interface TelegramOutboundPlan {
  readonly actions: TelegramOutboundAction[];
  readonly uploads: readonly TelegramOutboundUpload[];
}

/**
 * Wire-encode an already-rendered outbound payload into Telegram Bot API actions.
 * Segment canonicalization is intentionally not done here.
 */
export function formatOutboundActions(
  target: string | number,
  payload: unknown,
): TelegramOutboundAction[] {
  return formatOutboundPlan(target, payload).actions;
}

/**
 * formatOutboundActions 的上传感知变体：canonical MediaRef kind=base64/path
 * 的媒体段产出 `attach://` 占位 + uploads 清单（endpoint 走 multipart 表单上传）；
 * kind=url/file 保持字符串直发（file 即 Telegram file_id 不透明引用）。
 */
export function formatOutboundPlan(
  target: string | number,
  payload: unknown,
): TelegramOutboundPlan {
  const uploads: TelegramOutboundUpload[] = [];
  return { actions: buildOutboundActions(target, payload, uploads), uploads };
}

function buildOutboundActions(
  target: string | number,
  payload: unknown,
  uploads: TelegramOutboundUpload[],
): TelegramOutboundAction[] {
  const chatId = typeof target === 'number' ? target : (/^-?\d+$/.test(target) ? Number(target) : target);
  if (typeof payload === 'string') {
    const text = payload.trim();
    if (!text) throw new Error('No Telegram content to send');
    return [{ method: 'sendMessage', params: { chat_id: chatId, text } }];
  }

  const items: Array<string | TelegramWireSegment> = Array.isArray(payload)
    ? payload as Array<string | TelegramWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as TelegramWireSegment]
      : [];
  // A user without a public @username is only notified through a link to their id.
  const mentionedUserId = (item: TelegramWireSegment): string | undefined => {
    const id = ['at', 'mention'].includes(item.type) ? String(item.data?.target ?? item.data?.id ?? '') : '';
    return /^[1-9]\d*$/u.test(id) ? id : undefined;
  };
  const hasMarkdown = items.some((item) => typeof item !== 'string'
    && (['markdown', 'share'].includes(item.type) || mentionedUserId(item) !== undefined));
  const appendPlain = (value: unknown): string => hasMarkdown
    ? escapeTelegramHtml(String(value ?? ''))
    : String(value ?? '');
  const htmlMode = hasMarkdown ? { parse_mode: 'HTML' as const } : {};

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    if (!text.trim()) throw new Error('No Telegram content to send');
    return [{ method: 'sendMessage', params: { chat_id: chatId, text: text.trim() } }];
  }

  let textContent = '';
  let replyTo: number | undefined;
  let keyboard: TelegramInlineButton[][] | undefined;
  const actions: TelegramOutboundAction[] = [];

  const replyParams = (): { reply_parameters?: { message_id: number } } => (
    replyTo != null ? { reply_parameters: { message_id: replyTo } } : {}
  );

  const flushText = (): void => {
    if (!textContent.trim() && !keyboard) return;
    actions.push({ method: 'sendMessage', params: {
      chat_id: chatId,
      text: textContent.trim() || ' ',
      ...htmlMode,
      ...replyParams(),
      ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    } });
    textContent = '';
    keyboard = undefined;
  };

  /**
   * 媒体来源归一：唯一来源是 canonical `data.media` MediaRef。
   * kind=url/file → 字符串直发（file 即 Telegram file_id 不透明引用）；
   * kind=base64/path → attach:// 占位并登记上传。
   * 无 MediaRef 时 warn + 丢弃（返回 undefined）。
   */
  const mediaSource = (segType: string, data: Record<string, unknown>, defaultName: string): string | undefined => {
    const media = isMediaRef(data.media) ? data.media : undefined;
    if (!media) {
      logger.warn(formatCompact({
        op: 'telegram_outbound_media_dropped',
        type: segType,
        reason: 'missing_media_ref',
      }));
      return undefined;
    }
    if (media.kind === 'file' || media.kind === 'url') return media.value;
    const named = data.name ?? data.filename;
    let filename = typeof named === 'string' && named ? named : undefined;
    if (!filename && media.kind === 'path') {
      const raw = media.value.startsWith('file://') ? media.value.slice('file://'.length) : media.value;
      filename = raw.split(/[\\/]/).filter(Boolean).pop();
    }
    const attachName = `attach${uploads.length}`;
    uploads.push({
      attachName,
      filename: filename ?? defaultName,
      source: media.kind === 'base64'
        ? {
          kind: 'base64',
          data: media.value.startsWith('base64://')
            ? media.value.slice('base64://'.length)
            : media.value,
        }
        : {
          kind: 'path',
          path: media.value.startsWith('file://') ? media.value.slice('file://'.length) : media.value,
        },
      ...(media.mime_type ? { mimeType: media.mime_type } : {}),
    });
    return `attach://${attachName}`;
  };

  for (const item of items) {
    if (typeof item === 'string') {
      textContent += appendPlain(item);
      continue;
    }
    const data = item.data ?? {};
    switch (item.type) {
      case 'text':
        textContent += appendPlain(data.text ?? data.content ?? '');
        break;
      case 'markdown':
        textContent += markdownToTelegramHtml(String(data.content ?? data.text ?? ''));
        break;
      case 'share': {
        let url: URL;
        try { url = new URL(String(data.url ?? '')); } catch { throw new EndpointDeliveryError('invalid_payload', 'Telegram share requires an HTTP(S) URL', 'not_sent'); }
        if (!['http:', 'https:'].includes(url.protocol) || typeof data.title !== 'string' || !data.title.trim()) throw new EndpointDeliveryError('invalid_payload', 'Telegram share requires an HTTP(S) URL and title', 'not_sent');
        // Music and app metadata have no Telegram form: a song reads 「🎵 title - artist」 and the link
        // preview shows its cover; QQ app config is left out instead of refusing the message.
        const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
        const music = Boolean(artist || (typeof data.audio === 'string' && data.audio) || (typeof data.platform === 'string' && data.platform));
        textContent += `${music ? '🎵 ' : ''}<a href="${escapeTelegramHtml(url.href)}">${escapeTelegramHtml(data.title)}</a>${artist ? ` - ${escapeTelegramHtml(artist)}` : ''}`;
        const description = typeof data.description === 'string' && data.description ? data.description : data.content;
        if (typeof description === 'string' && description && description.trim() !== artist) textContent += `\n${escapeTelegramHtml(description)}`;
        break;
      }
      case 'at':
      case 'mention': {
        const target = data.target ?? data.id;
        const userId = mentionedUserId(item);
        const label = `@${appendPlain(data.name || target)}`;
        if (target) textContent += userId ? `<a href="tg://user?id=${userId}">${label}</a>` : label;
        break;
      }
      case 'reply': {
        const id = Number(data.id ?? data.message_id);
        if (Number.isFinite(id)) replyTo = id;
        break;
      }
      case 'keyboard': {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        if (!rows.length || rows.some(row => !Array.isArray(row) || !row.length)) throw new EndpointDeliveryError('invalid_payload', 'Telegram keyboard requires nonempty rows', 'not_sent');
        keyboard = rows.map((row) => {
          const buttons = Array.isArray(row) ? row : [];
          return buttons.map((btn) => {
            const record = btn && typeof btn === 'object'
              ? btn as { label?: string; text?: string; payload?: string; callback_data?: string; url?: string; disabled?: boolean; mode?: string }
              : {};
            const text = String(record.label ?? record.text ?? '');
            const callback = String(record.payload ?? record.callback_data ?? '');
            const url = typeof record.url === 'string' && record.url.trim() ? record.url.trim() : undefined;
            if (record.mode === 'command') throw new EndpointDeliveryError('unsupported_operation', 'Telegram command buttons are not implemented', 'not_sent');
            if (!text.trim()) throw new EndpointDeliveryError('invalid_payload', 'Telegram button label must be nonempty', 'not_sent');
            if (record.disabled) return { text, disabled: {} };
            if (url && /^https?:\/\//i.test(url)) return { text, url };
            if (Buffer.byteLength(callback, 'utf8') < 1 || Buffer.byteLength(callback, 'utf8') > 64) throw new EndpointDeliveryError('invalid_payload', 'Telegram callback payload must be 1-64 UTF-8 bytes and label nonempty', 'not_sent');
            return {
              text,
              callback_data: callback,
            };
          });
        });
        break;
      }
      case 'image': {
        if (keyboard) flushText();
        const photo = mediaSource('image', data, 'image.png');
        if (photo) {
          actions.push({
            method: 'sendPhoto',
            params: {
              chat_id: chatId,
              photo,
              caption: textContent.trim() || undefined,
              ...(textContent.trim() ? htmlMode : {}),
              ...replyParams(),
            },
          });
          textContent = '';
        }
        break;
      }
      case 'video': {
        if (keyboard) flushText();
        const video = mediaSource('video', data, 'video.mp4');
        if (video) {
          actions.push({
            method: 'sendVideo',
            params: {
              chat_id: chatId,
              video,
              caption: textContent.trim() || undefined,
              ...(textContent.trim() ? htmlMode : {}),
              ...replyParams(),
            },
          });
          textContent = '';
        }
        break;
      }
      case 'audio': {
        if (keyboard) flushText();
        const audio = mediaSource('audio', data, 'audio.mp3');
        if (audio) {
          actions.push({
            method: 'sendAudio',
            params: {
              chat_id: chatId,
              audio,
              caption: textContent.trim() || undefined,
              ...(textContent.trim() ? htmlMode : {}),
              ...replyParams(),
            },
          });
          textContent = '';
        }
        break;
      }
      case 'voice': {
        if (keyboard) flushText();
        const voice = mediaSource('voice', data, 'voice.ogg');
        if (voice) {
          actions.push({
            method: 'sendVoice',
            params: {
              chat_id: chatId,
              voice,
              caption: textContent.trim() || undefined,
              ...(textContent.trim() ? htmlMode : {}),
              ...replyParams(),
            },
          });
          textContent = '';
        }
        break;
      }
      case 'file': {
        if (keyboard) flushText();
        const document = mediaSource('file', data, 'file');
        if (document) {
          actions.push({
            method: 'sendDocument',
            params: {
              chat_id: chatId,
              document,
              caption: textContent.trim() || undefined,
              ...(textContent.trim() ? htmlMode : {}),
              ...replyParams(),
            },
          });
          textContent = '';
        }
        break;
      }
      case 'sticker': {
        const sticker = mediaSource('sticker', data, 'sticker.webp');
        if (sticker) {
          flushText();
          actions.push({
            method: 'sendSticker',
            params: { chat_id: chatId, sticker, ...replyParams() },
          });
        }
        break;
      }
      case 'telegram:sticker': {
        // Agent-authored sticker: an existing Telegram file_id or an http(s) URL only, never a host path.
        const sticker = typeof data.sticker === 'string' ? data.sticker.trim() : '';
        if (!sticker || /^(?:file:|base64:|attach:)/i.test(sticker) || (/[\\/]/.test(sticker) && !/^https?:\/\//i.test(sticker))) {
          throw new EndpointDeliveryError('invalid_payload', 'telegram:sticker requires a Telegram file_id or an http(s) URL', 'not_sent');
        }
        flushText();
        actions.push({ method: 'sendSticker', params: { chat_id: chatId, sticker, ...replyParams() } });
        break;
      }
      case 'telegram:poll': {
        const question = typeof data.question === 'string' ? data.question.trim() : '';
        const options = Array.isArray(data.options) ? data.options.map(String).filter(Boolean) : [];
        if (!question || options.length < 2) {
          throw new EndpointDeliveryError('invalid_payload', 'telegram:poll requires a question and at least two options', 'not_sent');
        }
        flushText();
        actions.push({ method: 'sendPoll', params: {
          chat_id: chatId, question, options,
          is_anonymous: data.is_anonymous !== false,
          allows_multiple_answers: data.allows_multiple_answers === true,
          ...replyParams(),
        } });
        break;
      }
      case 'location': {
        flushText();
        actions.push({
          method: 'sendLocation',
          params: {
            chat_id: chatId,
            latitude: Number(data.latitude ?? 0),
            longitude: Number(data.longitude ?? 0),
            ...replyParams(),
          },
        });
        break;
      }
      default:
        textContent += appendPlain(data.text ?? `[${item.type}]`);
    }
  }

  flushText();
  if (actions.length === 0) throw new Error('No Telegram content to send');

  return actions;
}

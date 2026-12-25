import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
import { validateDiscordGatewayFaultProxy } from './gateway-fault-proxy.js';
/** Discord Gateway protocol helpers. Canonicalization is owned by Core. */

import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { isMediaRef, type ConversationRef } from '@zhin.js/im';
import { discordGuildPermissionNamesFromChannelBitfield } from './sender-standing.js';
import type { Segment } from '@zhin.js/core/runtime';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { DEFAULT_DISCORD_SDK_LOG_LEVEL, DISCORD_SDK_LOG_LEVELS, isDiscordSdkLogLevel, type DiscordSdkLogLevel } from './sdk-logger.js';

const logger = getLogger('discord');

export interface DiscordActivity {
  readonly name: string;
  readonly type: 'PLAYING' | 'STREAMING' | 'LISTENING' | 'WATCHING' | 'COMPETING';
  readonly url?: string;
}

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface DiscordEndpointConfig extends EndpointProfileConfiguration {
  readonly id: string;
  readonly token: string;
  /** Default `gateway`. `interactions` uses httpHostToken POST + Ed25519 verify. */
  readonly connection?: 'gateway' | 'interactions';
  /** Test instance only: ws://127.0.0.1:PORT/ fault proxy. */
  readonly restApiProxy?: import('./rest-api-proxy.js').DiscordRestApiProxy;
  readonly gatewayFaultProxyUrl?: string;
  readonly intents?: readonly number[];
  readonly enableSlashCommands?: boolean;
  readonly globalCommands?: boolean;
  readonly defaultActivity?: DiscordActivity;
  readonly slashCommands?: readonly Record<string, unknown>[];
  /** Interactions-only fields. */
  readonly applicationId?: string;
  readonly publicKey?: string;
  readonly interactionsPath?: string;
  /** Level of Discord SDK client diagnostics (`error` / `warn` / `debug` / `off`, default `warn`). */
  readonly logLevel?: DiscordSdkLogLevel;
}

export interface ResolvedDiscordGatewayConfig {
  readonly context: 'discord';
  readonly connection: 'gateway';
  readonly id: string;
  readonly token: string;
  /** Test instance only: ws://127.0.0.1:PORT/ fault proxy. */
  readonly restApiProxy?: import('./rest-api-proxy.js').DiscordRestApiProxy;
  readonly gatewayFaultProxyUrl?: string;
  readonly intents?: readonly number[];
  readonly enableSlashCommands: boolean;
  readonly globalCommands: boolean;
  readonly defaultActivity?: DiscordActivity;
  readonly slashCommands?: readonly Record<string, unknown>[];
  readonly logLevel?: DiscordSdkLogLevel;
}

export interface ResolvedDiscordInteractionsConfig {
  readonly context: 'discord';
  readonly connection: 'interactions';
  readonly id: string;
  readonly token: string;
  readonly applicationId: string;
  readonly publicKey: string;
  readonly interactionsPath: string;
  readonly logLevel?: DiscordSdkLogLevel;
}

export type ResolvedDiscordConfig =
  | ResolvedDiscordGatewayConfig
  | ResolvedDiscordInteractionsConfig;

export interface DiscordInboundAttachment {
  readonly id?: string;
  readonly name?: string;
  readonly url?: string;
  readonly contentType?: string;
  readonly size?: number;
}

export interface DiscordInboundMessage {
  readonly event?: unknown;
  readonly platformSentAt?: number;
  readonly id: string;
  readonly content: string;
  readonly channelId: string;
  readonly channelKind: 'private' | 'group' | 'channel';
  readonly authorId: string;
  readonly authorName: string;
  /** Public CDN address of the author's (guild or global) avatar. */
  readonly authorAvatar?: string;
  readonly authorBot?: boolean;
  readonly createdTimestamp: number;
  readonly guildId?: string;
  /** The message was sent in a thread: its parent channel (the thread itself is `channelId`). */
  readonly threadParentId?: string;
  readonly isGuildOwner?: boolean;
  readonly permissionTokens?: readonly string[];
  /** ADR 0056 §1: guild permission flags as snake_case names (`ban_members`, …). */
  readonly platformPermissions?: readonly string[];
  /** ADR 0056 §1: the member's guild roles (`@everyone` excluded). */
  readonly authorRoles?: readonly { readonly id: string; readonly name?: string }[];
  readonly attachments?: readonly DiscordInboundAttachment[];
  readonly embedTitles?: readonly string[];
  readonly stickerNames?: readonly string[];
  readonly replyToId?: string;
  /** 入站 mentions 数组含 bot 用户时由 gateway connect 装配标注（Message.content 纯文本，@ 只能走 metadata）。 */
  readonly mentionedBot?: boolean;
}

export interface DiscordButtonInbound {
  readonly event?: unknown;
  readonly platformSentAt?: number;
  readonly guildId?: string;
  readonly id: string;
  readonly customId: string;
  readonly channelId: string;
  readonly channelKind: 'private' | 'group' | 'channel';
  /** Pressed inside a thread: its parent channel. */
  readonly threadParentId?: string;
  readonly userId: string;
  readonly userName: string;
  readonly sourceMessageId?: string;
}

export interface DiscordWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export interface DiscordOutboundComponentButton {
  type: 2;
  custom_id?: string;
  url?: string;
  label: string;
  style: number;
  disabled?: boolean;
}

export interface DiscordOutboundActionRow {
  type: 1;
  components: DiscordOutboundComponentButton[];
}

export interface DiscordOutboundBody {
  readonly reply?: { readonly messageReference: string; readonly failIfNotExists: boolean };
  readonly content?: string;
  /** Everyone and roles named by a segment. */
  readonly mentions?: { readonly everyone?: true; readonly roles?: readonly string[] };
  readonly embeds?: ReadonlyArray<Record<string, unknown>>;
  readonly files?: ReadonlyArray<{
    name: string;
    url?: string;
    file?: string;
    base64?: string;
  }>;
  readonly components?: ReadonlyArray<DiscordOutboundActionRow>;
}

export function resolveDiscordConfig(config: DiscordEndpointConfig): ResolvedDiscordConfig {
  if (config.restApiProxy && (!Number.isInteger(config.restApiProxy.port) || config.restApiProxy.port < 1 || config.restApiProxy.port > 65535)) throw new TypeError('Invalid Discord restApiProxy port');
  if (config.restApiProxy && config.connection === 'interactions') throw new TypeError('Discord restApiProxy requires gateway mode');
  const id = requiredEndpointField(config.id, 'id');
  const token = requiredEndpointField(config.token, 'token');
  const connection = config.connection ?? 'gateway';
  if (config.logLevel !== undefined && !isDiscordSdkLogLevel(config.logLevel)) {
    throw new TypeError(`Discord logLevel must be one of ${DISCORD_SDK_LOG_LEVELS.join(', ')}`);
  }
  const logLevel = config.logLevel ?? DEFAULT_DISCORD_SDK_LOG_LEVEL;
  const intents = parseDiscordIntentsInput(config.intents);

  if (connection === 'interactions') {
    const applicationId = requiredEndpointField(config.applicationId, 'applicationId');
    const publicKey = requiredEndpointField(config.publicKey, 'publicKey');
    return {
      context: 'discord',
      connection: 'interactions',
      id,
      token,
      applicationId,
      publicKey,
      interactionsPath: config.interactionsPath || '/discord/interactions',
      logLevel,
    };
  }

  return {
    context: 'discord',
    connection: 'gateway',
    id,
    token,
    ...(config.restApiProxy ? { restApiProxy: config.restApiProxy } : {}),
    gatewayFaultProxyUrl: config.gatewayFaultProxyUrl ? validateDiscordGatewayFaultProxy(config.gatewayFaultProxyUrl) : undefined,
    intents,
    enableSlashCommands: config.enableSlashCommands === true,
    globalCommands: config.globalCommands === true,
    defaultActivity: config.defaultActivity,
    slashCommands: config.slashCommands,
    logLevel,
  };
}

/**
 * Normalizes Discord Gateway Intents from either YAML/JSON `number[]` or a Console RPC string
 * (comma-separated integers or JSON integer array; blank string clears back to default intents).
 */
export function parseDiscordIntentsInput(raw: unknown): readonly number[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw)) {
    const out: number[] = [];
    for (const item of raw) {
      if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0) {
        throw new TypeError('Discord intents must be non-negative safe integers');
      }
      if (!out.includes(item)) out.push(item);
    }
    return out;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('[')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new TypeError('Discord intents JSON array is invalid');
      }
      if (!Array.isArray(parsed)) {
        throw new TypeError('Discord intents JSON must be an array of integers');
      }
      const normalized = parseDiscordIntentsInput(parsed);
      return normalized && normalized.length > 0 ? normalized : undefined;
    }
    const parts = trimmed.split(/[\s,]+/u).filter(Boolean);
    const out: number[] = [];
    for (const part of parts) {
      if (!/^\d+$/u.test(part)) {
        throw new TypeError(`Invalid Discord intent bit: ${part}`);
      }
      const num = Number(part);
      if (!Number.isSafeInteger(num) || num < 0) {
        throw new TypeError(`Invalid Discord intent bit: ${part}`);
      }
      if (!out.includes(num)) out.push(num);
    }
    return out.length > 0 ? out : undefined;
  }
  throw new TypeError('Discord intents must be an array of non-negative integers');
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'token' | 'applicationId' | 'publicKey',
): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Discord endpoint requires a non-empty ${field}`);
  }
  return value.trim();
}

export function resolveChannelKind(channelType: number | string | undefined): 'private' | 'group' | 'channel' {
  // discord.js ChannelType.DM = 1, GroupDM = 3
  if (channelType === 1 || channelType === 'DM' || channelType === 'private') return 'private';
  if (channelType === 3 || channelType === 'GroupDM' || channelType === 'group') return 'group';
  return 'channel';
}

/**
 * 入站归一化 → ConversationRef：DM → 'private'；GroupDM → 'group'；
 * guild 频道 → 'channel' + guild 容器进 parent（guild 是频道容器，kind 'channel'）。
 * 线程（thread）：会话 id 是父频道、`threadId` 是线程频道（ConversationRef 的子话题约定），
 * 所以父频道上的角色 / 功能配置在线程里同样生效（ADR 0056 §2）；出站用 {@link discordChannelOf}。
 * endpoint.adapter = owner PluginId（CapabilityId 以 \0 分隔）。
 */
export function discordInboundConversation(
  endpointKey: string,
  msg: {
    readonly channelId: string;
    readonly channelKind: 'private' | 'group' | 'channel';
    readonly guildId?: string;
    readonly threadParentId?: string;
  },
): ConversationRef {
  const thread = msg.channelKind === 'channel' && msg.threadParentId && msg.threadParentId !== msg.channelId;
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind: msg.channelKind,
    id: thread ? msg.threadParentId! : msg.channelId,
    ...(thread ? { threadId: msg.channelId } : {}),
    ...(msg.guildId && msg.channelKind === 'channel'
      ? { parent: { kind: 'channel' as const, id: msg.guildId } }
      : {}),
  };
}

/** The Discord channel a conversation's messages live in: the thread when there is one. */
export function discordChannelOf(conversation: Pick<ConversationRef, 'id' | 'threadId'>): string {
  return conversation.threadId ?? conversation.id;
}

export function senderDisplayName(msg: DiscordInboundMessage): string {
  return msg.authorName || msg.authorId;
}

/** Build inbound text for OutboundMessageService.receive (gateway owns reply routing). */
export function formatInboundContent(msg: DiscordInboundMessage): string {
  const parts: string[] = [];
  if (msg.content?.trim()) parts.push(msg.content.trim());
  for (const title of msg.embedTitles ?? []) {
    parts.push(`[embed: ${title}]`);
  }
  for (const name of msg.stickerNames ?? []) {
    parts.push(`[sticker: ${name}]`);
  }
  const text = parts.join('\n').trim();
  return text;
}

/**
 * Marks the `custom_id` of a quick-reply button (`mode: 'command'`): a click is delivered as the text
 * its user would have typed. An interactive payload (`prefix:session:id`) has its own handler and
 * stays an ordinary callback.
 */
const COMMAND_ID_PREFIX = 'cmd>';
const CUSTOM_ID_LIMIT = 100;
const CONTENT_LIMIT = 2000;
const INTERACTIVE_PAYLOAD = /^[a-z0-9_]+:[^:\s]+:[a-z0-9_-]+$/i;

function quickReplyOf(button: { payload?: string; url?: string; mode?: string }): string | undefined {
  return button.mode === 'command' && !button.url && typeof button.payload === 'string' && button.payload.trim() !== ''
    && !INTERACTIVE_PAYLOAD.test(button.payload) ? button.payload : undefined;
}

/** A cut command would run as a different one, so a quick reply that does not fit is written as text. */
function exceedsCustomId(command: string | undefined): command is string {
  return command !== undefined && COMMAND_ID_PREFIX.length + command.length > CUSTOM_ID_LIMIT;
}

/** The clicked button's payload; `command` when it is a quick reply. */
export function readButtonPayload(interaction: DiscordButtonInbound): { readonly payload: string; readonly command: boolean } {
  const command = interaction.customId.startsWith(COMMAND_ID_PREFIX);
  return { payload: command ? interaction.customId.slice(COMMAND_ID_PREFIX.length) : interaction.customId, command };
}

export function formatButtonContent(interaction: DiscordButtonInbound): string {
  const { payload, command } = readButtonPayload(interaction);
  return command ? payload : `[action: ${payload}]`;
}

function attachmentMediaKind(contentType: string | undefined): 'image' | 'audio' | 'video' | 'file' {
  if (contentType?.startsWith('image/')) return 'image';
  if (contentType?.startsWith('audio/')) return 'audio';
  if (contentType?.startsWith('video/')) return 'video';
  return 'file';
}

/**
 * 入站消息 → canonical Segment[]；引用与附件不重复编码进文本视图。
 * 附件 url 是 Discord CDN 真实 http(s) 地址，MediaRef kind=url；
 * embeds / stickers 仅留在纯文本视图，不进段（最小侵入）。
 */
export function formatInboundSegments(msg: DiscordInboundMessage): Segment[] {
  const out: Segment[] = [];
  if (msg.replyToId) {
    out.push({ type: 'reply', data: { message_id: msg.replyToId } });
  }
  const text = msg.content?.trim();
  if (text) out.push({ type: 'text', data: { text } });
  for (const attachment of msg.attachments ?? []) {
    if (!attachment.url) continue;
    const kind = attachmentMediaKind(attachment.contentType);
    out.push({
      type: kind,
      data: {
        media: {
          kind: 'url',
          value: attachment.url,
          ...(attachment.contentType ? { mime_type: attachment.contentType } : {}),
        },
        ...(attachment.name
          ? kind === 'image'
            ? { alt: attachment.name }
            : { name: attachment.name }
          : {}),
      },
    });
  }
  return out;
}

/**
 * button interaction → action 段（Wave 1 C interactive 约定：
 * {type:'action', data:{id, payload, sourceMessageId?}}），
 * 与 formatButtonContent / metadata.payload 同源。
 */
export function formatButtonSegments(interaction: DiscordButtonInbound): Segment[] {
  const { payload, command } = readButtonPayload(interaction);
  return [{
    type: 'action',
    data: {
      id: interaction.id,
      payload,
      ...(interaction.sourceMessageId
        ? { sourceMessageId: interaction.sourceMessageId }
        : {}),
    },
  }, ...(command ? [{ type: 'text', data: { text: payload } }] : [])];
}

/**
 * Wire-encode an already-rendered outbound payload into Discord message body.
 * Segment canonicalization is intentionally not done here.
 */
export function formatOutboundBody(payload: unknown): DiscordOutboundBody {
  if (typeof payload === 'string') {
    return { content: payload };
  }

  const segments: Array<string | DiscordWireSegment> = Array.isArray(payload)
    ? payload as Array<string | DiscordWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as DiscordWireSegment]
      : [];

  if (segments.length === 0) {
    return {
      content: payload == null
        ? ''
        : typeof payload === 'object'
          ? JSON.stringify(payload)
          : String(payload),
    };
  }

  let content = '';
  const embeds: Record<string, unknown>[] = [];
  const files: Array<{ name: string; url?: string; file?: string; base64?: string }> = [];
  let components: DiscordOutboundBody['components'];
  const longReplies: string[] = [];
  let everyone = false;
  const roles = new Set<string>();
  let reply: DiscordOutboundBody['reply'];

  for (const item of segments) {
    if (typeof item === 'string') {
      content += item;
      continue;
    }
    const data = item.data ?? {};
    switch (item.type) {
      case 'text':
        content += String(data.text ?? data.content ?? '');
        break;
      case 'markdown':
        content += String(data.content ?? data.text ?? '');
        break;
      case 'at':
      case 'mention': {
        const target = data.target ?? data.id;
        if (target === 'all') {
          everyone = true;
          content += '@everyone';
        } else if (target != null && String(target)) content += `<@${String(target)}>`;
        break;
      }
      case 'channel_mention':
        content += `<#${String(data.id ?? '')}>`;
        break;
      case 'role_mention':
        content += `<@&${String(data.id ?? '')}>`;
        if (data.id != null && String(data.id)) roles.add(String(data.id));
        break;
      case 'emoji':
        content += data.animated
          ? `<a:${String(data.name)}:${String(data.id)}>`
          : `<:${String(data.name)}:${String(data.id)}>`;
        break;
      case 'image':
      case 'audio':
      case 'video':
      case 'file': {
        // canonical MediaRef 唯一媒体来源（中央 normalizeOutboundPayload 已保证形状）
        const media = data.media;
        if (!isMediaRef(media)) {
          logger.warn(formatCompact({
            op: 'discord_outbound_media_dropped',
            type: item.type,
            reason: 'missing_media_ref',
          }));
          break;
        }
        const extension = ({
          'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
          'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg',
          'audio/wav': 'wav', 'video/mp4': 'mp4', 'video/webm': 'webm',
        } as Record<string, string>)[media.mime_type?.split(';')[0].trim().toLowerCase() ?? ''];
        const name = media.file_name
          ?? (typeof data.name === 'string' && data.name ? data.name : `${item.type}${extension ? `.${extension}` : ''}`);
        if (media.kind === 'url') {
          files.push({ name, url: media.value });
        } else if (media.kind === 'base64') {
          files.push({ name, base64: media.value });
        } else if (media.kind === 'path') {
          files.push({ name, file: media.value });
        } else {
          // kind=file：Discord 无平台不透明文件引用，无法投递
          logger.warn(formatCompact({
            op: 'discord_outbound_media_dropped',
            type: item.type,
            reason: 'unsupported_media_kind',
            kind: media.kind,
          }));
        }
        break;
      }
      case 'reply':
        if (typeof data.message_id === 'string' && data.message_id) {
          reply = { messageReference: data.message_id, failIfNotExists: true };
        }
        break;
      case 'share':
        embeds.push({ title: String(data.title ?? ''), url: String(data.url ?? ''), description: String(data.description ?? data.content ?? ''), ...(data.image ? { image: { url: String(data.image) } } : {}) });
        break;
      case 'embed':
      case 'discord:embed':
        embeds.push({ ...data });
        break;
      case 'keyboard': {
        const rows = (data.rows ?? []) as Array<Array<{
          label: string;
          payload?: string;
          url?: string;
          disabled?: boolean;
          style?: string;
          mode?: string;
        }>>;
        for (const button of rows.flat()) {
          const command = quickReplyOf(button);
          if (exceedsCustomId(command)) longReplies.push(`${button.label}：${command}`);
        }
        const shown = rows.map(row => row.filter(button => !exceedsCustomId(quickReplyOf(button)))).filter(row => row.length > 0);
        if (shown.length === 0) break;
        components = shown.map((row) => ({
          type: 1 as const,
          components: row.map((btn) => {
            const url = typeof btn.url === 'string' && /^https?:\/\//i.test(btn.url.trim()) ? btn.url.trim() : undefined;
            if (url) {
              return {
                type: 2 as const,
                url,
                label: btn.label,
                style: 5,
                disabled: !!btn.disabled,
              };
            }
            return {
              type: 2 as const,
              custom_id: `${quickReplyOf(btn) === undefined ? '' : COMMAND_ID_PREFIX}${String(btn.payload ?? '')}`.slice(0, CUSTOM_ID_LIMIT),
              label: btn.label,
              style: btn.style === 'danger' ? 4 : btn.style === 'primary' ? 1 : 2,
              disabled: !!btn.disabled,
            };
          }),
        }));
        break;
      }
      default:
        if (data.text != null) content += String(data.text);
        break;
    }
  }

  content = content.trim();
  // Written last and only as far as they fit: the answer itself must still be sendable.
  for (const line of longReplies) {
    const next = content ? `${content}\n${line}` : line;
    if (next.length <= CONTENT_LIMIT) content = next;
  }

  return {
    ...(content ? { content } : {}),
    ...(everyone || roles.size > 0 ? { mentions: { ...(everyone ? { everyone: true as const } : {}), ...(roles.size > 0 ? { roles: [...roles] } : {}) } } : {}),
    ...(embeds.length > 0 ? { embeds: embeds.slice(0, 10) } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(components ? { components } : {}),
    ...(reply ? { reply } : {}),
  };
}

export function activityTypeCode(
  type: DiscordActivity['type'],
): number {
  const map = {
    PLAYING: 0,
    STREAMING: 1,
    LISTENING: 2,
    WATCHING: 3,
    COMPETING: 5,
  } as const;
  return map[type] ?? 0;
}

/** interactions 验签时间戳时效窗口（防重放）。 */
export const DISCORD_SIGNATURE_MAX_AGE_MS = 5 * 60_000;

export function verifyDiscordInteractionSignature(
  publicKeyHex: string,
  body: string,
  signature: string,
  timestamp: string,
  nowMs: number = Date.now(),
): boolean {
  if (!publicKeyHex || !signature || !timestamp) return false;
  try {
    // 时效窗口 ±5min，超出直接拒绝（timestamp 为秒）
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(nowMs - ts * 1000) > DISCORD_SIGNATURE_MAX_AGE_MS) {
      return false;
    }
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'),
        Buffer.from(publicKeyHex, 'hex'),
      ]),
      format: 'der',
      type: 'spki',
    });
    return cryptoVerify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

export function formatSlashCommandContent(interaction: Record<string, unknown>): string {
  const data = interaction.data as {
    name?: string;
    options?: Array<{ name: string; value: unknown }>;
  } | undefined;
  const parts = [`/${data?.name ?? 'command'}`];
  for (const opt of data?.options ?? []) {
    parts.push(`${opt.name}:${String(opt.value)}`);
  }
  return parts.join(' ');
}

/** Thread channel types (announcement / public / private thread) carry `parent_id`, the channel they belong to. */
const THREAD_CHANNEL_TYPES = new Set([10, 11, 12]);

/** Parent channel of a raw API channel object when it is a thread. */
const DISCORD_CDN = 'https://cdn.discordapp.com';

/**
 * Avatar of a raw API user (`{ id, avatar, discriminator }`): the custom avatar hash, else the
 * default avatar Discord itself shows (`(id >> 22) % 6`, or `discriminator % 5` for legacy tags).
 */
export function discordUserAvatarUrl(user: Record<string, unknown> | undefined): string | undefined {
  const id = typeof user?.id === 'string' ? user.id : undefined;
  if (!id || !/^\d{1,20}$/u.test(id)) return undefined;
  const hash = typeof user?.avatar === 'string' && /^(a_)?[0-9a-f]{32}$/u.test(user.avatar) ? user.avatar : undefined;
  if (hash) return `${DISCORD_CDN}/avatars/${id}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=128`;
  const discriminator = Number(user?.discriminator ?? 0);
  const index = discriminator > 0 ? discriminator % 5 : Number((BigInt(id) >> 22n) % 6n);
  return `${DISCORD_CDN}/embed/avatars/${index}.png`;
}

/** discord.js `displayAvatarURL()` of a member / user, when the object has one. */
export function discordDisplayAvatar(entity: unknown): string | undefined {
  const target = entity as { displayAvatarURL?: (options?: { size?: number }) => string } | null | undefined;
  if (!target || typeof target.displayAvatarURL !== 'function') return undefined;
  try {
    const url = target.displayAvatarURL({ size: 128 });
    return typeof url === 'string' && url.startsWith('https://') ? url : undefined;
  } catch { return undefined; }
}

export function discordThreadParentOf(channel: unknown): string | undefined {
  if (!channel || typeof channel !== 'object') return undefined;
  const raw = channel as { type?: unknown; parent_id?: unknown };
  return THREAD_CHANNEL_TYPES.has(Number(raw.type)) && typeof raw.parent_id === 'string' && raw.parent_id ? raw.parent_id : undefined;
}

export function interactionToInboundMessage(interaction: Record<string, unknown>): DiscordInboundMessage {
  const member = interaction.member as { user?: Record<string, unknown>; permissions?: unknown; roles?: unknown } | undefined;
  const user = member?.user
    ?? (interaction.user as Record<string, unknown> | undefined);
  const guildId = interaction.guild_id != null ? String(interaction.guild_id) : undefined;
  const authorAvatar = discordUserAvatarUrl(user);
  // ADR 0056 §1: guild-level names only (the interaction bitfield includes channel overwrites).
  const platformPermissions = guildId ? discordGuildPermissionNamesFromChannelBitfield(member?.permissions) : [];
  const authorRoles = guildId && Array.isArray(member?.roles)
    ? member.roles.map(String).filter((id) => id && id !== guildId).map((id) => ({ id }))
    : [];
  return {
    event: interaction,
    id: String(interaction.id),
    content: formatSlashCommandContent(interaction),
    channelId: String(interaction.channel_id ?? ''),
    channelKind: interaction.guild_id ? 'channel' : 'private',
    ...(discordThreadParentOf(interaction.channel) ? { threadParentId: discordThreadParentOf(interaction.channel)! } : {}),
    authorId: String(user?.id ?? ''),
    authorName: String(user?.username ?? user?.id ?? ''),
    ...(authorAvatar ? { authorAvatar } : {}),
    createdTimestamp: Date.now(),
    guildId,
    ...(platformPermissions.length ? { platformPermissions } : {}),
    ...(authorRoles.length ? { authorRoles } : {}),
  };
}

/**
 * QQ WebSocket transport: bot factory and inbound message normalization.
 */
import path from 'node:path';
import { createQqStreamAgent } from './stream-proxy.js';
import {
  Bot,
  ReceiverMode,
  type ApproveJoinRequestOptions,
  type Sendable,
  type SuggestPrompt,
} from 'qq-official-bot';
import { publicAvatarUrl, type EndpointTransportState } from 'zhin.js/adapter';
import type { MediaRef, Segment } from '@zhin.js/im';
import type { QqOutboundMessage } from './outbound.js';
import type { QqReplySource } from './passive-reply.js';

/** Per-send options. `msgSeq` numbers replies to one passive source (≥ 1.3.3); `suggestPrompt` is C2C text/Markdown only (≥ 1.3.6). */
export interface QqSendOptions {
  readonly msgSeq?: number;
  readonly suggestPrompt?: readonly (string | SuggestPrompt)[];
}
import type { QqChannelKind, QqInboundMessage, ResolvedQqWebsocketConfig } from './protocol.js';
import { DEFAULT_QQ_SDK_LOG_LEVEL } from './sdk-logger.js';

/** SDK business surface exposed to plugins without bypassing Endpoint lifecycle ownership. */
export type QqOfficialApi = Pick<Bot,
  | 'messageService'
  | 'fileProcessor'
  | 'guildService'
  | 'channelService'
  | 'memberService'
  | 'permissionService'
  | 'reactionService'
  | 'scheduleService'
  | 'threadService'
  | 'audioService'
  | 'botService'
  | 'groupService'
  | 'getGroupAnnounces'
  | 'menuPanelService'
  | 'group'
  | 'user'
  | 'channel'
  | 'direct'
  | 'guild'
>;

export type QqBotTransport = Bot;

interface QqOfficialBotLifecycle {
  stop(): Promise<unknown>;
  readonly sessionManager: {
    userClose: boolean;
    readonly connectionManager?: { destroy(): void };
    readonly authManager?: { destroy(): void };
  };
}

/**
 * qq-official-bot 1.2 used a separate connection manager; 1.3 moved WebSocket
 * ownership into the receiver, but Session.stop() still leaves the auth refresh
 * manager alive. Mark the session closed, clean up legacy connections when
 * present, stop the receiver, then destroy auth refresh at the SDK boundary.
 */
export async function stopQqOfficialBot(bot: QqOfficialBotLifecycle): Promise<void> {
  const session = bot.sessionManager;
  session.userClose = true;
  session.connectionManager?.destroy();
  try {
    await bot.stop();
  } finally {
    session.authManager?.destroy();
  }
}

export function bindQqBotInboundEvents(
  bot: QqBotTransport,
  admitRaw: (raw: unknown) => void,
): void {
  bot.on('message.group', admitRaw);
  bot.on('message.guild', admitRaw);
  bot.on('message.private', admitRaw);
}

export function normalizeQqMessage(raw: unknown): QqInboundMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as {
    message_id?: string | number;
    message_type?: string;
    sub_type?: string;
    user_id?: string | number;
    group_id?: string | number;
    group_openid?: string;
    channel_id?: string | number;
    guild_id?: string | number;
    raw_message?: string;
    timestamp?: number;
    message?: unknown;
    sender?: { user_id?: string | number; user_name?: string; roles?: (string | number)[] };
    member?: { roles?: (string | number)[] };
    author?: { member_openid?: string; user_openid?: string; id?: string; username?: string; avatar?: string };
    /** AT 事件载荷：被 @ 的用户列表；is_you 标识当前机器人，bot 标识机器人账号 */
    mentions?: Array<{ id?: string | number; bot?: boolean; is_you?: boolean; member_openid?: string; member_role?: string }>;
  };
  if (msg.message_id == null) return null;

  let channelKind: QqChannelKind = 'private';
  let channelId = '';

  const isGroup = msg.message_type === 'group'
    || (msg.message_type == null && (msg.group_id != null || msg.group_openid != null));
  const isGuild = msg.message_type === 'guild'
    || (msg.message_type == null && !isGroup && msg.guild_id != null && msg.channel_id != null);

  if (isGuild) {
    channelKind = msg.sub_type === 'direct' ? 'direct' : 'channel';
    channelId = channelKind === 'direct'
      ? String(msg.guild_id ?? '')
      : String(msg.channel_id ?? '');
  } else if (isGroup) {
    channelKind = 'group';
    channelId = String(msg.group_id ?? msg.group_openid ?? '');
  } else {
    channelKind = 'private';
    channelId = String(msg.user_id ?? msg.author?.user_openid ?? msg.author?.id ?? '');
  }
  if (!channelId) return null;

  const authorId = String(
    msg.sender?.user_id
    ?? msg.user_id
    ?? msg.author?.member_openid
    ?? msg.author?.user_openid
    ?? msg.author?.id
    ?? '',
  );
  const content = extractTextContent(msg.message) || msg.raw_message || '';
  const segments = extractCanonicalSegments(msg.message);
  const authorAvatar = publicAvatarUrl(msg.author?.avatar);
  const rawRoles = msg.member?.roles ?? msg.sender?.roles;
  const authorRoles = Array.isArray(rawRoles) ? rawRoles.map(String) : undefined;
  // 统一按 mentions 判定 @：is_you 精确标识当前机器人（群载荷实测字段）。
  // 群里 @ 另一个机器人时 mentions 带 bot:true 但无 is_you，不能误判为 @ 当前机器人，
  // 故群场景只认 is_you；bot 回退仅限频道 AT_MESSAGE_CREATE（该事件仅 @ 当前
  // 机器人时下发，其 mentions 无 is_you）。
  const mentioned = Array.isArray(msg.mentions)
    && msg.mentions.some((m) => m?.is_you === true || (m?.bot === true && channelKind !== 'group'));

  return {
    id: String(msg.message_id),
    event: raw,
    ...(typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp) ? { platformSentAt: msg.timestamp * 1_000 } : {}),
    content,
    channelKind,
    channelId,
    authorId,
    authorName: msg.sender?.user_name || msg.author?.username || authorId,
    ...(authorAvatar ? { authorAvatar } : {}),
    authorRoles,
    timestamp: Date.now(),
    guildId: msg.guild_id != null ? String(msg.guild_id) : undefined,
    rawMessage: msg.raw_message,
    ...(segments.length > 0 ? { segments } : {}),
    ...(mentioned ? { mentioned: true } : {}),
  };
}

/**
 * SDK 解析后的消息段（text/at/face/image/video/audio/file/reply）→ canonical Segment[]。
 * 附件段的 url 已由 SDK 归一（补 https:// 前缀）；mime 无法从载荷得知时按类型给默认。
 */
function extractCanonicalSegments(message: unknown): Segment[] {
  if (!Array.isArray(message)) return [];
  const out: Segment[] = [];
  for (const seg of message) {
    if (!seg || typeof seg !== 'object') continue;
    const item = seg as { type?: string; data?: Record<string, unknown> };
    const type = item.type ?? '';
    const data = item.data ?? {};
    switch (type) {
      case 'text': {
        const text = String(data.text ?? '');
        if (text) out.push({ type: 'text', data: { text } });
        break;
      }
      case 'at': {
        const target = String(data.user_id ?? data.id ?? '');
        if (!target) break;
        const name = typeof data.username === 'string' && data.username
          ? data.username
          : undefined;
        out.push({ type: 'mention', data: name ? { target, name } : { target } });
        break;
      }
      case 'face': {
        const id = data.id;
        if (id == null) break;
        out.push({ type: 'face', data: { id: id as string | number } });
        break;
      }
      case 'image':
      case 'video':
      case 'audio':
      case 'file': {
        const url = typeof data.url === 'string' ? data.url : '';
        if (!url) break;
        const media: MediaRef = {
          kind: 'url',
          value: url,
          mime_type: defaultMimeForSegment(type),
          ...(typeof data.name === 'string' && data.name ? { file_name: data.name } : {}),
          ...(typeof data.size === 'number' ? { size: data.size } : {}),
        };
        if (type === 'image') out.push({ type: 'image', data: { media } });
        else if (type === 'video') out.push({ type: 'video', data: { media } });
        else if (type === 'audio') out.push({ type: 'audio', data: { media } });
        else out.push({ type: 'file', data: { media, ...(media.file_name ? { name: media.file_name } : {}) } });
        break;
      }
      case 'reply': {
        const messageId = String(data.id ?? data.message_id ?? '');
        if (messageId) out.push({ type: 'reply', data: { message_id: messageId } });
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function defaultMimeForSegment(type: string): string | undefined {
  switch (type) {
    case 'image': return 'image/jpeg';
    case 'video': return 'video/mp4';
    case 'audio': return 'audio/mpeg';
    default: return undefined;
  }
}

function extractTextContent(message: unknown): string {
  if (typeof message === 'string') return message;
  if (!Array.isArray(message)) return '';
  return message
    .map((seg) => {
      if (!seg || typeof seg !== 'object') return '';
      const item = seg as { type?: string; data?: { text?: string }; text?: string };
      if (item.type === 'text') return String(item.data?.text ?? item.text ?? '');
      return '';
    })
    .join('');
}

export function qqWebsocketBotOptions(config: ResolvedQqWebsocketConfig): ConstructorParameters<typeof Bot<ReceiverMode.WEBSOCKET>>[0] {
  return { handleProcessErrors: false, appid: config.appid, secret: config.secret,
    mode: ReceiverMode.WEBSOCKET, sandbox: config.sandbox,
    dataDir: path.join(process.cwd(), 'data', 'qq'), logLevel: config.logLevel ?? DEFAULT_QQ_SDK_LOG_LEVEL,
    ...(config.intents ? { intents: config.intents as never } : {}),
    ...(config.accessTokenUrl ? { accessTokenUrl: config.accessTokenUrl } : {}),
    ...(config.gatewayUrl ? { gatewayUrl: config.gatewayUrl } : {}),
  };
}

/** SDK 1.3.3 has no public receiver configuration/state accessor. This seam only reads its verified native fields. */
export function configureQqWebsocketReceiver(bot: Bot<ReceiverMode.WEBSOCKET>, config: ResolvedQqWebsocketConfig) {
  const receiver = bot.receiver as unknown as {
    config: { autoReconnect: boolean; agent?: import('node:https').Agent };
    isReady?: boolean; isStarted?: boolean; isClosed?: boolean; handler?: { ws?: { readyState: number } };
  };
  receiver.config.autoReconnect = false;
  const agent = config.streamProxy ? createQqStreamAgent(config.streamProxy) : undefined;
  receiver.config.agent = agent;
  const observeError = () => undefined;
  bot.receiver.on('error', observeError);
  return {
    state(): EndpointTransportState {
      const state = receiver.handler?.ws?.readyState;
      if (state === 1 && receiver.isReady && receiver.isClosed === false) return 'open';
      if (state === 0) return 'connecting';
      return receiver.isStarted ? 'reconnecting' : 'closed';
    },
    dispose(): void { bot.receiver.off('error', observeError); agent?.destroy(); },
  };
}

/** Session.stop leaves Auth refresh alive for reconnect; actual instance retirement destroys it. */
export function disposeQqAuthorization(bot: Bot): void {
  const session = bot.sessionManager as unknown as { authManager: { destroy(): void } };
  session.authManager.destroy();
}

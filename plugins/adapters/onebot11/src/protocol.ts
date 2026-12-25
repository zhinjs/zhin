import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * OneBot 11 protocol helpers (no legacy Adapter/Endpoint / segment-mapper).
 * Canonicalization is owned by gateway/core before endpoint.send.
 * Spec: https://github.com/botuniverse/onebot-11
 */
import { EndpointDeliveryError, isMediaRef, type MediaRef, type ConversationRef, type PlatformStanding } from '@zhin.js/im';
import { toCanonicalSegments, type Segment } from '@zhin.js/core';
import { formatCompact, getLogger } from '@zhin.js/logger';

const logger = getLogger('onebot11');

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface OneBot11EndpointConfig extends EndpointProfileConfiguration {
  readonly connection?: 'ws' | 'wss';
  readonly id: string;
  readonly access_token?: string;
  readonly url?: string;
  readonly path?: string;
  readonly reconnect_interval?: number;
  readonly heartbeat_interval?: number;
}

export interface OneBot11ConfigBase {
  readonly context: 'onebot11';
  readonly id: string;
  readonly access_token?: string;
}

/** 正向 WebSocket：应用连 OneBot 实现的 WS 服务器 */
export interface OneBot11WsConfig extends OneBot11ConfigBase {
  readonly connection: 'ws';
  readonly url: string;
  readonly reconnect_interval: number;
  readonly heartbeat_interval: number;
}

/** 反向 WebSocket（slice 1 deferred — needs httpHostToken） */
export interface OneBot11WssConfig extends OneBot11ConfigBase {
  readonly connection: 'wss';
  readonly path: string;
  readonly heartbeat_interval: number;
}

export type ResolvedOneBot11Config = OneBot11WsConfig | OneBot11WssConfig;

export interface OneBot11Sender {
  readonly role?: string;
  readonly nickname?: string;
  readonly card?: string;
  readonly title?: string;
}

export interface OneBot11Segment {
  type: string;
  data?: Record<string, unknown>;
}

export interface OneBot11Event {
  post_type: string;
  self_id?: number | string;
  message_type?: string;
  sub_type?: string;
  message_id?: number | string;
  user_id?: number | string;
  group_id?: number | string;
  sender?: OneBot11Sender;
  message?: OneBot11Segment[];
  raw_message?: string;
  time?: number;
  notice_type?: string;
  request_type?: string;
  [key: string]: unknown;
}

export interface OneBot11ActionRequest {
  action: string;
  params: Record<string, unknown>;
  echo?: string;
}

export interface OneBot11ActionResponse {
  status: 'ok' | 'failed';
  retcode: number;
  data?: unknown;
  message?: string;
  echo?: string;
}

export interface OneBot11WireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

function normalizeConnection(
  connection: string | undefined,
): 'ws' | 'wss' {
  if (connection === 'ws' || connection === 'wss') return connection;
  return 'ws';
}

export function resolveOneBot11Config(config: OneBot11EndpointConfig): ResolvedOneBot11Config {
  const connection = normalizeConnection(config.connection);
  const id = requiredEndpointField(config.id, 'id');
  const access_token = optionalEndpointField(config.access_token);

  if (connection === 'ws') {
    const url = requiredEndpointField(config.url, 'url');
    return {
      context: 'onebot11',
      connection: 'ws',
      id,
      access_token,
      url,
      reconnect_interval: config.reconnect_interval ?? 5000,
      heartbeat_interval: config.heartbeat_interval ?? 30_000,
    };
  }

  if (connection === 'wss') {
    const path = requiredEndpointField(config.path, 'path');
    return {
      context: 'onebot11',
      connection: 'wss',
      id,
      access_token,
      path,
      heartbeat_interval: config.heartbeat_interval ?? 30_000,
    };
  }

  throw new TypeError(`Unknown OneBot11 connection: ${String(connection)}`);
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'url' | 'path',
): string {
  const resolved = optionalEndpointField(value);
  if (!resolved) {
    throw new TypeError(`OneBot11 endpoint requires a non-empty ${field}`);
  }
  return resolved;
}

function optionalEndpointField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 判断是否为消息事件（post_type=message） */
export function isMessageEvent(
  ev: OneBot11Event,
): ev is OneBot11Event & { message_id: number | string } {
  return ev.post_type === 'message' && ev.message_id != null;
}

/** 从事件得到场景 id：私聊 user_id，群 group_id */
export function getChannelId(ev: OneBot11Event): string {
  if (ev.message_type === 'group' && ev.group_id != null) return String(ev.group_id);
  if (ev.group_id != null && ev.message_type !== 'private') return String(ev.group_id);
  if (ev.user_id != null) return String(ev.user_id);
  return '';
}

/**
 * 入站归一化 → ConversationRef：OneBot 11 `group` 消息 → kind 'group'，
 * 其余（private 及带 group_id 的非 private 事件按群处理）→ kind 'private'。
 * OneBot 11 无 guild/temp 容器概念，不填 parent。
 */
export function onebot11InboundConversation(endpointKey: string, ev: OneBot11Event): ConversationRef {
  const kind = ev.message_type === 'group' || (ev.group_id != null && ev.message_type !== 'private')
    ? 'group' as const
    : 'private' as const;
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind,
    id: getChannelId(ev),
  };
}

/** Build inbound text for OutboundMessageService.receive */
export function formatInboundContent(ev: OneBot11Event): string {
  if (Array.isArray(ev.message)) {
    return ev.message
      .map((seg) => (seg.type === 'text' ? String(seg.data?.text ?? '') : ''))
      .join('');
  }
  // 与 isCqStringRelayed 读同一个来源（字符串 message 优先），文本视图与来源判定不会分家。
  const source = cqStringSource(ev);
  return source === undefined ? '' : stripCqCodes(source).trim();
}

function stripCqCodes(input: string): string {
  let result = '';
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf('[CQ:', cursor);
    if (start < 0) return result + input.slice(cursor);
    result += input.slice(cursor, start);
    const end = input.indexOf(']', start + 4);
    if (end < 0) return result + input.slice(start);
    cursor = end + 1;
  }
  return result;
}

/**
 * #1250（ADR 0067 D8）：CQ 字符串上报格式下，只有带合规 id 的 reply 码会被解析（成为 replyTo，
 * 本身就不写证据）；其余任何 CQ 码（含 at / face，与数组格式里非文本段一律计来源保持一致）
 * 都使这条消息失败关闭。参数值按 CQ 规范转义，不含 `,` `[` `]`。
 */
const CQ_REPLY_CODE_RE = /\[CQ:reply((?:,[A-Za-z_][\w.-]*=[^,[\]]*)*)\]/y;

/** CQ 字符串的入站来源判定结果。 */
export interface CqStringProvenance {
  /** 形如 `[CQ:reply,id=…]` 的引用 id。 */
  readonly replyToId?: string;
  /**
   * 含 reply 以外的任何 CQ 码（at / face / json / xml / forward / markdown / image …），或出现
   * 不属于任何合规 CQ 码的方括号（不合规实现把卡片 JSON 原样塞进串里时就是这样）：
   * 文本视图无法证明只是发送者亲手输入，失败关闭。
   */
  readonly foreign: boolean;
}

/** 扫描 CQ 字符串：取 reply 引用 id，并判定是否含纯文本与 reply 以外的内容。 */
export function inspectCqString(input: string): CqStringProvenance {
  let replyToId: string | undefined;
  let foreign = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === ']') {
      foreign = true;
      continue;
    }
    if (ch !== '[') continue;
    CQ_REPLY_CODE_RE.lastIndex = i;
    const reply = CQ_REPLY_CODE_RE.exec(input);
    const id = reply ? /,id=([^,]+)/.exec(reply[1] ?? '')?.[1] : undefined;
    if (!reply || !id) {
      foreign = true;
      continue;
    }
    replyToId ??= id;
    i += reply[0].length - 1;
  }
  return { ...(replyToId ? { replyToId } : {}), foreign };
}

/** 字符串上报格式下的原始 CQ 串；数组格式返回 undefined。 */
function cqStringSource(ev: { readonly message?: unknown; readonly raw_message?: unknown }): string | undefined {
  if (Array.isArray(ev.message)) return undefined;
  // 字符串上报格式（post_message_format: "string"）下 message 实为 CQ 串，类型仍按数组声明。
  if (typeof ev.message === 'string') return ev.message;
  return typeof ev.raw_message === 'string' ? ev.raw_message : undefined;
}

/**
 * #1250（ADR 0067 D8）：字符串上报格式且串里有 reply 以外的 CQ 码时为 true；`message` 与
 * `raw_message` 同为字符串却不一致时也为 true（无法确定文本视图读的是哪一个，失败关闭）。
 * 入站按 `forwarded` 投递，IM 运行时不为它保留"本人原文"证据（失败关闭）。
 */
export function isCqStringRelayed(ev: OneBot11Event): boolean {
  const source = cqStringSource(ev);
  if (source === undefined) return false;
  if (typeof ev.raw_message === 'string' && ev.raw_message !== source) return true;
  return inspectCqString(source).foreign;
}

export function senderDisplayName(ev: OneBot11Event): string {
  const name = ev.sender?.card || ev.sender?.nickname;
  if (typeof name === 'string' && name) return name;
  return ev.user_id != null ? String(ev.user_id) : '';
}

/**
 * Runtime Message.sender 必须是用户 ID（agent bridge 用它与 endpointMaster 比对）。
 * user_id 缺失时兜底为空串，绝不回退到显示名。
 */
export function senderUserId(ev: OneBot11Event): string {
  return ev.user_id != null ? String(ev.user_id) : '';
}

/** 公开的 QQ 头像地址。OneBot v11 的事件不带头像，它的 user_id 就是 QQ 号；非数字号码（其他实现）不上报。 */
export function senderAvatar(ev: OneBot11Event): string | undefined {
  const id = senderUserId(ev);
  return /^[1-9]\d{4,11}$/u.test(id) ? `https://q1.qlogo.cn/g?b=qq&nk=${id}&s=100` : undefined;
}

/**
 * ADR 0056 §1：群消息 `sender.role`（owner / admin / member）→ `sender.platform.standing`。
 * 私聊不上报；未知角色词不上报。OneBot v11 没有平台原生角色与权限位。
 */
export function onebot11SenderStanding(ev: OneBot11Event): PlatformStanding | undefined {
  if (ev.message_type !== 'group') return undefined;
  const role = ev.sender?.role;
  return role === 'owner' || role === 'admin' || role === 'member' ? { standing: role } : undefined;
}

/** 显示名（群名片优先）放 metadata.nickname；没有则返回 undefined，不写该字段。 */
export function senderNickname(ev: OneBot11Event): string | undefined {
  const name = ev.sender?.card || ev.sender?.nickname;
  return typeof name === 'string' && name ? name : undefined;
}

/**
 * 回复引用 id：优先取 message 数组中的 {type:'reply', data:{id}} 段，字符串上报格式取 `[CQ:reply,id=…]`；
 * 兼容部分实现把 reply 放在事件顶层（标量或带 message_id 的对象）。
 */
export function extractQuoteId(ev: OneBot11Event): string | undefined {
  if (Array.isArray(ev.message)) {
    for (const seg of ev.message) {
      if (seg?.type === 'reply' && seg.data?.id != null) return String(seg.data.id);
    }
  }
  const source = cqStringSource(ev);
  const cqReply = source !== undefined ? inspectCqString(source).replyToId : undefined;
  if (cqReply) return cqReply;
  const reply = ev.reply;
  if (typeof reply === 'number' || typeof reply === 'string') return String(reply);
  if (reply && typeof reply === 'object' && 'message_id' in reply) {
    const id = (reply as { message_id?: unknown }).message_id;
    if (id != null) return String(id);
  }
  return undefined;
}

const CQ_AT_CODE_RE = /\[CQ:at((?:,[A-Za-z_][\w.-]*=[^,[\]]*)*)\]/g;

/** 扫描 message 段（或 CQ 字符串）中的 at，qq 等于本机 uin（self_id）即视为被 @；`qq:'all'`（@全体）不算。 */
export function isOneBot11BotMentioned(input: {
  readonly selfId: string | undefined;
  readonly message?: readonly OneBot11Segment[] | string;
  readonly raw_message?: string;
}): boolean {
  if (!input.selfId) return false;
  if (Array.isArray(input.message)) {
    return input.message.some((seg) => {
      if (seg?.type !== 'at' || seg.data?.qq == null) return false;
      const qq = String(seg.data.qq);
      return qq !== 'all' && qq === input.selfId;
    });
  }
  const source = cqStringSource(input);
  if (!source) return false;
  for (const match of source.matchAll(CQ_AT_CODE_RE)) {
    const qq = /,qq=([^,]+)/.exec(match[1] ?? '')?.[1]?.trim();
    if (qq && qq !== 'all' && qq === input.selfId) return true;
  }
  return false;
}

/** Inbound fields extracted from an event for gateway.receive (ws / wss 两个 endpoint 共用). */
export interface OneBot11InboundFields {
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly endpointId: string;
  readonly mentioned: boolean;
  readonly replyTo: { readonly id: string } | undefined;
  readonly segments?: readonly Segment[];
  /** ADR 0067 D8：字符串上报格式下含 at / face / reply 以外的 CQ 码（见 isCqStringRelayed）。 */
  readonly forwarded?: true;
}

/** 构造 gateway.receive 的 metadata 与提升字段（ws / wss 两个 endpoint 共用）。 */
export function formatInboundMetadata(
  ev: OneBot11Event,
  endpoint: string,
): OneBot11InboundFields {
  const selfId = ev.self_id != null ? String(ev.self_id) : undefined;
  const nickname = senderNickname(ev);
  const quoteId = extractQuoteId(ev);
  const mentioned = isOneBot11BotMentioned({ selfId, message: ev.message, raw_message: ev.raw_message });
  const segments = Array.isArray(ev.message) ? toCanonicalSegments(ev.message) : undefined;
  return {
    metadata: Object.freeze({
      message_type: ev.message_type,
      user_id: ev.user_id != null ? String(ev.user_id) : undefined,
      group_id: ev.group_id != null ? String(ev.group_id) : undefined,
      time: ev.time,
      self_id: selfId,
      role: ev.sender?.role,
      ...(nickname ? { nickname } : {}),
    }),
    endpointId: endpoint,
    mentioned,
    replyTo: quoteId ? { id: quoteId } : undefined,
    ...(segments?.length ? { segments } : {}),
    ...(isCqStringRelayed(ev) ? { forwarded: true as const } : {}),
  };
}

/**
 * canonical MediaRef → OneBot `file` 参数：url 直传、base64 → `base64://`、
 * 本地路径 → `file://`（路径在 OneBot 实现侧解析）、kind=file 不透明引用原样透传。
 */
export function mediaRefToOneBotFile(media: MediaRef): string {
  if (media.kind === 'base64') {
    return media.value.startsWith('base64://') ? media.value : `base64://${media.value}`;
  }
  if (media.kind === 'path') {
    return media.value.startsWith('file://') ? media.value : `file://${media.value}`;
  }
  return media.value;
}

/** 媒体段 data 里的 canonical-only 字段，不进 OneBot wire。 */
const MEDIA_DATA_SKIP_KEYS = new Set(['media', 'alt']);

/**
 * image / record / video 段：只消费 canonical `data.media` MediaRef，
 * 映射为 OneBot `file` 参数；无 MediaRef 时 warn + 丢弃（返回 null）。
 */
function oneBotMediaSegment(
  type: 'image' | 'record' | 'video',
  data: Record<string, unknown>,
): OneBot11Segment | null {
  if (!isMediaRef(data.media)) {
    logger.warn(formatCompact({
      op: 'onebot11_outbound_media_dropped',
      type,
      reason: 'missing_media_ref',
    }));
    return null;
  }
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!MEDIA_DATA_SKIP_KEYS.has(key)) extra[key] = value;
  }
  return { type, data: { ...extra, file: mediaRefToOneBotFile(data.media) } };
}

/**
 * canonical Segment → OneBot 11 数组段：
 * - mention → at（`qq: target`）；
 * - reply（`message_id`）→ reply（`id`）；
 * - image / audio→record / video 的 MediaRef → `file`（url / base64:// / file:// / 不透明引用）；
 * - file 段无 OneBot 11 消息段承载（文件走 upload_*_file API），warn + 丢弃；
 * - face 取 `id`；
 * - 其余（已是 wire 形状的段、平台扩展段）原样透传。
 * 返回 null 表示该段被丢弃。
 */
function canonicalToOneBotSegment(segment: OneBot11WireSegment): OneBot11Segment | null {
  const data = segment.data ?? {};
  switch (segment.type) {
    case 'markdown':
    case 'keyboard':
      throw new EndpointDeliveryError('unsupported_operation', `OneBot11 standard has no ${segment.type} message segment`, 'not_sent');
    case 'share': {
      if (typeof data.url !== 'string' || !/^https?:\/\//.test(data.url) || typeof data.title !== 'string' || !data.title) {
        throw new EndpointDeliveryError('unsupported_operation', 'Invalid OneBot11 share URL or title', 'not_sent');
      }
      // The standard share has no music or app fields: a song keeps 「🎵 title - artist」 and its cover, app config is left out.
      const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
      const music = Boolean(artist || (typeof data.audio === 'string' && data.audio) || (typeof data.platform === 'string' && data.platform));
      const content = typeof data.description === 'string' && data.description ? data.description : data.content;
      return { type: 'share', data: { url: data.url, title: `${music ? '🎵 ' : ''}${data.title}${artist ? ` - ${artist}` : ''}`,
        ...(typeof content === 'string' && content && content.trim() !== artist ? { content } : {}),
        ...(typeof data.image === 'string' ? { image: data.image } : {}) } };
    }

    case 'mention': {
      const target = data.target ?? data.qq ?? data.id;
      if (target == null) return { type: segment.type, data };
      return { type: 'at', data: { qq: String(target) } };
    }
    case 'reply': {
      const messageId = data.message_id ?? data.id;
      if (messageId == null) return { type: segment.type, data };
      return { type: 'reply', data: { id: String(messageId) } };
    }
    case 'face': {
      if (data.id == null) return { type: segment.type, data };
      return { type: 'face', data: { id: data.id } };
    }
    case 'image':
    case 'record':
    case 'video':
      return oneBotMediaSegment(segment.type, data);
    case 'audio':
      return oneBotMediaSegment('record', data);
    case 'file':
      logger.warn(formatCompact({
        op: 'onebot11_outbound_media_dropped',
        type: 'file',
        reason: 'file_segment_not_supported',
      }));
      return null;
    default:
      return { type: segment.type, data };
  }
}

/**
 * Wire-encode an already-rendered outbound payload into OneBot 11 message segments.
 * 入参假定已经 core `normalizeOutboundPayload` 归一为 canonical Segment[]；
 * 媒体段只消费 canonical `data.media`（无 MediaRef 的媒体段 warn + 丢弃），
 * 其余 wire 形状段（at / 平台扩展段）原样透传。
 */
export function formatOutboundSegments(payload: unknown): OneBot11Segment[] {
  if (typeof payload === 'string') {
    return [{ type: 'text', data: { text: payload } }];
  }

  const items: Array<string | OneBot11WireSegment> = Array.isArray(payload)
    ? payload as Array<string | OneBot11WireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as OneBot11WireSegment]
      : [];

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    return [{ type: 'text', data: { text } }];
  }

  const segs: OneBot11Segment[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      segs.push({ type: 'text', data: { text: item } });
      continue;
    }
    const seg = canonicalToOneBotSegment(item);
    if (seg) segs.push(seg);
  }
  return segs.length ? segs : [{ type: 'text', data: { text: '' } }];
}

export function buildSendAction(
  conversation: ConversationRef,
  message: OneBot11Segment[],
): { action: string; params: Record<string, unknown> } {
  if (conversation.kind === 'group') {
    return {
      action: 'send_group_msg',
      params: {
        group_id: Number(conversation.id) || conversation.id,
        message,
      },
    };
  }
  return {
    action: 'send_private_msg',
    params: {
      user_id: Number(conversation.id) || conversation.id,
      message,
    },
  };
}

/** Build WS connect URL + headers (access_token via Bearer + query). */
export function buildWsConnectOptions(config: OneBot11WsConfig): {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly safeUrl: string;
} {
  const headers: Record<string, string> = {};
  let connectUrl = config.url;
  if (config.access_token) {
    headers.Authorization = `Bearer ${config.access_token}`;
    const url = new URL(config.url);
    url.searchParams.set('access_token', config.access_token);
    connectUrl = url.toString();
  }
  const safeUrl = new URL(connectUrl);
  safeUrl.searchParams.delete('access_token');
  return { url: connectUrl, headers, safeUrl: safeUrl.toString() };
}

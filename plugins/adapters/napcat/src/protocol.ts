import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * NapCat protocol helpers (OneBot 11 + NapCat extensions).
 * No legacy Adapter/Endpoint / segment-mapper.
 * Canonicalization is owned by gateway/core before endpoint.send.
 */
import { EndpointDeliveryError, isMediaRef, type MediaRef, type ConversationRef, type PlatformStanding } from '@zhin.js/im-contract';
import { formatCompact, getLogger } from '@zhin.js/logger';

const logger = getLogger('napcat');

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface NapCatEndpointConfig extends EndpointProfileConfiguration {
  readonly connection?: 'ws' | 'wss' | 'http';
  readonly id: string;
  readonly access_token?: string;
  readonly url?: string;
  readonly path?: string;
  readonly http_url?: string;
  readonly post_path?: string;
  readonly reconnect_interval?: number;
  readonly heartbeat_interval?: number;
  readonly poll_interval?: number;
}

export interface NapCatConfigBase {
  readonly context: 'napcat';
  readonly id: string;
  readonly access_token?: string;
}

/** 正向 WebSocket：应用连 NapCat WS */
export interface NapCatWsConfig extends NapCatConfigBase {
  readonly connection: 'ws';
  readonly url: string;
  readonly reconnect_interval: number;
  readonly heartbeat_interval: number;
}

/** 反向 WebSocket：httpHostToken WS upgrade 入站/出站 */
export interface NapCatWssConfig extends NapCatConfigBase {
  readonly connection: 'wss';
  readonly path: string;
  readonly heartbeat_interval: number;
}

/** HTTP API + POST 上报：httpHostToken POST 入站 + http_url/{action} 出站 */
export interface NapCatHttpConfig extends NapCatConfigBase {
  readonly connection: 'http';
  readonly http_url: string;
  readonly post_path: string;
  readonly poll_interval: number;
}

export type ResolvedNapCatConfig = NapCatWsConfig | NapCatWssConfig | NapCatHttpConfig;

export interface NapCatSender {
  readonly role?: string;
  readonly nickname?: string;
  readonly card?: string;
  readonly title?: string;
  readonly user_id?: number;
}

export interface MessageSegment {
  type: string;
  data?: Record<string, unknown>;
}

export interface NapCatEvent {
  post_type: string;
  self_id?: number | string;
  message_type?: string;
  sub_type?: string;
  message_id?: number | string;
  user_id?: number | string;
  group_id?: number | string;
  sender?: NapCatSender;
  message?: MessageSegment[] | string;
  raw_message?: string;
  time?: number;
  notice_type?: string;
  request_type?: string;
  [key: string]: unknown;
}

export type NapCatMessageEvent = NapCatEvent & {
  post_type: 'message' | 'message_sent';
  message_id: number | string;
  user_id: number | string;
};

export interface NapCatActionRequest {
  action: string;
  params: Record<string, unknown>;
  echo?: string;
}

export interface NapCatActionResponse {
  status: string;
  retcode: number;
  data?: unknown;
  echo?: string;
  message?: string;
  wording?: string;
}

/** OneBot 11: async/1 is submitted without a known result, not a rejection.
 * https://github.com/botuniverse/onebot-11/blob/master/communication/http.md#响应
 */
export function readNapCatActionResponse(value: unknown): NapCatActionResponse {
  if (!value || typeof value !== 'object' || !('status' in value) || !('retcode' in value)
    || !Number.isInteger(value.retcode)) throw new EndpointDeliveryError('delivery_unconfirmed', 'NapCat returned an invalid action response', 'unknown');
  const response = value as NapCatActionResponse;
  if (response.status === 'failed' && response.retcode !== 0 && response.retcode !== 1) {
    throw new EndpointDeliveryError('platform_rejected',
      `NapCat action failed [${response.retcode}]: ${response.message || response.wording || 'unknown'}`, 'rejected');
  }
  if (response.status !== 'ok' || response.retcode !== 0) throw new EndpointDeliveryError('delivery_unconfirmed',
    'NapCat did not confirm the action result', 'unknown');
  return response;
}

export interface NapCatWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export interface ParsedSendTarget {
  readonly message_type: 'private' | 'group';
  readonly id: string;
}

function normalizeConnection(
  connection: string | undefined,
): 'ws' | 'wss' | 'http' {
  if (connection === 'wss' || connection === 'http') return connection;
  return 'ws';
}

export function resolveNapCatConfig(config: NapCatEndpointConfig): ResolvedNapCatConfig {
  const connection = normalizeConnection(config.connection);
  const id = requiredEndpointField(config.id, 'id');
  const access_token = optionalEndpointField(config.access_token);

  if (connection === 'ws') {
    const url = requiredEndpointField(config.url, 'url');
    return {
      context: 'napcat',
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
      context: 'napcat',
      connection: 'wss',
      id,
      access_token,
      path,
      heartbeat_interval: config.heartbeat_interval ?? 30_000,
    };
  }

  if (connection === 'http') {
    const http_url = requiredEndpointField(config.http_url, 'http_url');
    const post_path = requiredEndpointField(config.post_path, 'post_path');
    return {
      context: 'napcat',
      connection: 'http',
      id,
      access_token,
      http_url,
      post_path,
      poll_interval: config.poll_interval ?? 30_000,
    };
  }

  throw new TypeError(`Unknown NapCat connection: ${String(connection)}`);
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'url' | 'path' | 'http_url' | 'post_path',
): string {
  const resolved = optionalEndpointField(value);
  if (!resolved) {
    throw new TypeError(`NapCat endpoint requires a non-empty ${field}`);
  }
  return resolved;
}

function optionalEndpointField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function isMessageEvent(
  ev: NapCatEvent,
): ev is NapCatMessageEvent {
  return (ev.post_type === 'message' || ev.post_type === 'message_sent')
    && ev.message_id != null;
}

export function getChannelId(ev: NapCatEvent): string {
  if (ev.message_type === 'group' && ev.group_id != null) return String(ev.group_id);
  if (ev.group_id != null && ev.message_type !== 'private') return String(ev.group_id);
  if (ev.user_id != null) return String(ev.user_id);
  return '';
}

/**
 * 入站归一化 → ConversationRef：群消息 → kind 'group'；私聊临时会话
 * （sub_type 'group'）→ kind 'private' + 群容器进 `parent`；其余私聊 → 'private'。
 */
export function napcatInboundConversation(endpointKey: string, ev: NapCatEvent): ConversationRef {
  const endpoint = { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey };
  const isGroup = ev.message_type === 'group' || (ev.group_id != null && ev.message_type !== 'private');
  if (isGroup && ev.group_id != null) {
    return { endpoint, kind: 'group', id: String(ev.group_id) };
  }
  if (ev.sub_type === 'group' && ev.group_id != null) {
    return {
      endpoint,
      kind: 'private',
      id: ev.user_id != null ? String(ev.user_id) : '',
      parent: { kind: 'group', id: String(ev.group_id) },
    };
  }
  return { endpoint, kind: 'private', id: ev.user_id != null ? String(ev.user_id) : '' };
}

/** 出站：ConversationRef → OneBot 私聊/群聊目标。 */
export function napcatOutboundTarget(conversation: ConversationRef): ParsedSendTarget {
  return {
    message_type: conversation.kind === 'group' ? 'group' : 'private',
    id: conversation.id,
  };
}

export function formatInboundContent(ev: NapCatEvent): string {
  if (Array.isArray(ev.message)) {
    return ev.message
      .map((seg) => (seg.type === 'text' ? String(seg.data?.text ?? '') : ''))
      .join('');
  }
  if (typeof ev.message === 'string') return stripCqCodes(ev.message).trim();
  return typeof ev.raw_message === 'string'
    ? stripCqCodes(ev.raw_message).trim()
    : '';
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
function cqStringSource(ev: NapCatEvent): string | undefined {
  if (Array.isArray(ev.message)) return undefined;
  if (typeof ev.message === 'string') return ev.message;
  return typeof ev.raw_message === 'string' ? ev.raw_message : undefined;
}

/**
 * #1250（ADR 0067 D8）：字符串上报格式且串里有 reply 以外的 CQ 码时为 true；`message` 与
 * `raw_message` 同为字符串却不一致时也为 true（无法确定文本视图读的是哪一个，失败关闭）。
 * 入站按 `forwarded` 投递，IM 运行时不为它保留"本人原文"证据（失败关闭）。
 */
export function isCqStringRelayed(ev: NapCatEvent): boolean {
  const source = cqStringSource(ev);
  if (source === undefined) return false;
  if (typeof ev.raw_message === 'string' && ev.raw_message !== source) return true;
  return inspectCqString(source).foreign;
}

/**
 * 入站 sender 语义：必须是用户 ID（Runtime Message contract）。
 * 显示名走 metadata.nickname，见 senderNickname。
 */
/**
 * ADR 0056 §1：群消息 `sender.role`（owner / admin / member）→ `sender.platform.standing`。
 * 私聊与未知角色词不上报；OneBot / NapCat 没有平台原生角色与权限位。
 */
export function napcatSenderStanding(ev: NapCatEvent): PlatformStanding | undefined {
  if (ev.message_type !== 'group') return undefined;
  const role = ev.sender?.role;
  return role === 'owner' || role === 'admin' || role === 'member' ? { standing: role } : undefined;
}

export function senderUserId(ev: NapCatEvent): string {
  return ev.user_id != null ? String(ev.user_id) : '';
}

/** 显示名（群名片 card 优先于 nickname），没有则 undefined。 */
export function senderNickname(ev: NapCatEvent): string | undefined {
  const name = ev.sender?.card || ev.sender?.nickname;
  return typeof name === 'string' && name ? name : undefined;
}

/**
 * 回复引用 id：优先取 message 数组中的 {type:'reply', data:{id}} 段，字符串上报格式取 `[CQ:reply,id=…]`；
 * 兼容部分实现把 reply 放在事件顶层（标量或带 message_id 的对象）。
 */
export function extractQuoteId(ev: NapCatEvent): string | undefined {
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
const MEDIA_DATA_SKIP_KEYS = new Set(['media', 'alt', 'url', 'base64', 'file', 'mime_type']);

/**
 * 媒体段 → OneBot wire：媒体来源唯一认 canonical `data.media`（MediaRef-only，
 * 无 legacy 字段回读）。缺失或形状非法时 warn + 丢弃（返回 null）。
 */
function oneBotMediaSegment(
  type: 'image' | 'record' | 'video' | 'file',
  data: Record<string, unknown>,
): MessageSegment | null {
  if (!isMediaRef(data.media)) {
    logger.warn(formatCompact({
      op: 'napcat_outbound_media_dropped',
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
 * - image / audio→record / video 的 MediaRef → `file`（url / base64:// / file://），
 *   无 canonical `data.media` 的媒体段丢弃（返回 null）；
 * - face 取 `id`；
 * - 其余（NapCat 扩展段、已是 wire 形状的段）原样透传。
 */
function canonicalToOneBotSegment(segment: NapCatWireSegment): MessageSegment | null {
  const data = segment.data ?? {};
  switch (segment.type) {
    case 'markdown':
    case 'share':
    case 'keyboard':
      // Core degrades these first (`segments.unsupported`, markdown / interactive text policies).
      throw new EndpointDeliveryError('unsupported_operation', `NapCat direct ${segment.type} sending is not supported`, 'not_sent');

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
    case 'file': {
      // NapCat's file segment takes the same `file` source plus the shown file name.
      const segment = oneBotMediaSegment('file', data);
      const name = typeof data.name === 'string' && data.name ? data.name
        : isMediaRef(data.media) && data.media.file_name ? data.media.file_name : undefined;
      return segment && name ? { type: 'file', data: { ...segment.data, name } } : segment;
    }
    case 'napcat:node':
      // Agent-authored merged-forward node (napcat_send_forward_msg); NapCat sends `node` arrays as a forward.
      return { type: 'node', data };
    default:
      return { type: segment.type, data };
  }
}

/**
 * Wire-encode an already-rendered outbound payload into OneBot message segments.
 * 入参假定已经 core `normalizeOutboundPayload` 归一为 canonical Segment[]；
 * 媒体段（image/audio/video）仅认 canonical `data.media`，缺失则 warn + 丢弃；
 * 非媒体的 wire 段（at 等）原样透传。
 */
export function formatOutboundSegments(payload: unknown): MessageSegment[] {
  if (typeof payload === 'string') {
    return [{ type: 'text', data: { text: payload } }];
  }

  const items: Array<string | NapCatWireSegment> = Array.isArray(payload)
    ? payload as Array<string | NapCatWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as NapCatWireSegment]
      : [];

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    return [{ type: 'text', data: { text } }];
  }

  const segs: MessageSegment[] = [];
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
  target: ParsedSendTarget,
  message: MessageSegment[],
): { action: string; params: Record<string, unknown> } {
  if (target.message_type === 'group') {
    return {
      action: 'send_group_msg',
      params: {
        group_id: Number(target.id) || target.id,
        message,
      },
    };
  }
  return {
    action: 'send_private_msg',
    params: {
      user_id: Number(target.id) || target.id,
      message,
    },
  };
}

/** Build WS connect URL + headers (access_token via Bearer + query). */
export function buildWsConnectOptions(config: NapCatWsConfig): {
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

export interface NapCatHttpOptions {
  readonly http_url: string;
  readonly access_token?: string;
  readonly signal?: AbortSignal;
}

/**
 * 向 NapCat HTTP API 发送动作请求：POST {http_url}/{action}。
 * 供 connection:http 出站与纯协议测试使用。
 */
export async function callNapCatHttpAction(
  options: NapCatHttpOptions,
  action: string,
  params: Record<string, unknown> = {},
): Promise<NapCatActionResponse> {
  const base = options.http_url.replace(/\/$/, '');
  const url = `${base}/${action}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.access_token) {
    headers.Authorization = `Bearer ${options.access_token}`;
  }
  const res = await fetch(url, {
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const text = await res.text();
  if (res.status !== 200) {
    const rejected = [400, 401, 403, 404, 406, 429].includes(res.status);
    throw new EndpointDeliveryError(rejected ? 'platform_rejected' : 'delivery_unconfirmed',
      `NapCat HTTP ${res.status}: ${text}`, rejected ? 'rejected' : 'unknown');
  }
  let data: unknown;
  try { data = JSON.parse(text); }
  catch (cause) { throw new EndpointDeliveryError('delivery_unconfirmed', 'NapCat returned invalid JSON', 'unknown', { cause }); }
  return readNapCatActionResponse(data);
}

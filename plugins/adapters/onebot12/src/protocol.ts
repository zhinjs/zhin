import { endpointUnreachableError, type EndpointProfileConfiguration } from 'zhin.js/adapter';
import { readOnebot12Response } from './response.js';
/**
 * OneBot 12 protocol helpers (no legacy Adapter/Endpoint / segment-mapper).
 * Canonicalization is owned by gateway/core before endpoint.send.
 * Spec: https://12.onebot.dev/
 */
import { EndpointDeliveryError, isMediaRef, type MediaRef, type ConversationRef } from '@zhin.js/im';
import { formatCompact, getLogger } from '@zhin.js/logger';

const logger = getLogger('onebot12');

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface OneBot12EndpointConfig extends EndpointProfileConfiguration {
  readonly platform: string;
  readonly userId: string;
  readonly connection?: 'ws' | 'webhook' | 'wss';
  readonly id: string;
  readonly access_token?: string;
  readonly url?: string;
  readonly path?: string;
  readonly api_url?: string;
  readonly reconnect_interval?: number;
  readonly heartbeat_interval?: number;
}

export interface OneBot12ConfigBase {
  readonly platform: string;
  readonly userId: string;
  readonly context: 'onebot12';
  readonly id: string;
  readonly access_token?: string;
}

/** 正向 WebSocket：应用连 OneBot 实现的 WS 服务器 */
export interface OneBot12WsConfig extends OneBot12ConfigBase {
  readonly connection: 'ws';
  readonly url: string;
  readonly reconnect_interval: number;
  readonly heartbeat_interval: number;
}

/** HTTP Webhook：httpHostToken POST 入站 + api_url HTTP 出站 */
export interface OneBot12WebhookConfig extends OneBot12ConfigBase {
  readonly connection: 'webhook';
  readonly path: string;
  readonly api_url: string;
}

/** 反向 WebSocket：httpHostToken WS upgrade 入站/出站 */
export interface OneBot12WssConfig extends OneBot12ConfigBase {
  readonly connection: 'wss';
  readonly path: string;
  readonly heartbeat_interval: number;
}

export type ResolvedOneBot12Config = OneBot12WsConfig | OneBot12WebhookConfig | OneBot12WssConfig;

export interface OneBot12Self {
  readonly platform: string;
  readonly user_id: string;
}

export interface OneBot12Event {
  id: string;
  time: number;
  type: 'meta' | 'message' | 'notice' | 'request';
  detail_type: string;
  sub_type: string;
  self: OneBot12Self;
  message_id?: string;
  message?: OneBot12Segment[];
  alt_message?: string;
  user_id?: string;
  group_id?: string;
  channel_id?: string;
  guild_id?: string;
  [key: string]: unknown;
}

export interface OneBot12Segment {
  type: string;
  data?: Record<string, unknown>;
}

export interface OneBot12ActionRequest {
  readonly self: OneBot12Self;
  action: string;
  params: Record<string, unknown>;
  echo?: string;
}

export interface OneBot12ActionResponse {
  status: 'ok' | 'failed';
  retcode: number;
  data?: unknown;
  message: string;
  echo?: string;
}

export interface OneBot12HttpOptions {
  readonly self: OneBot12Self;
  readonly signal?: AbortSignal;
  readonly url: string;
  readonly access_token?: string;
}

export interface OneBot12WireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

export function resolveOneBot12Config(config: OneBot12EndpointConfig): ResolvedOneBot12Config {
  const connection = config.connection ?? 'ws';
  const id = requiredEndpointField(config.id, 'id');
  const platform = requiredEndpointField(config.platform, 'platform');
  const userId = requiredEndpointField(config.userId, 'userId');
  const access_token = optionalEndpointField(config.access_token);

  if (connection === 'ws') {
    const url = requiredEndpointField(config.url, 'url');
    return {
      context: 'onebot12', platform, userId,
      connection: 'ws',
      id,
      access_token,
      url,
      reconnect_interval: config.reconnect_interval ?? 5000,
      heartbeat_interval: config.heartbeat_interval ?? 30_000,
    };
  }

  if (connection === 'webhook') {
    const path = requiredEndpointField(config.path, 'path');
    const api_url = requiredEndpointField(config.api_url, 'api_url');
    return {
      context: 'onebot12', platform, userId,
      connection: 'webhook',
      id,
      access_token,
      path,
      api_url,
    };
  }

  if (connection === 'wss') {
    const path = requiredEndpointField(config.path, 'path');
    return {
      context: 'onebot12', platform, userId,
      connection: 'wss',
      id,
      access_token,
      path,
      heartbeat_interval: config.heartbeat_interval ?? 30_000,
    };
  }

  throw new TypeError(`Unknown OneBot12 connection: ${String(connection)}`);
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'url' | 'path' | 'api_url' | 'platform' | 'userId',
): string {
  const resolved = optionalEndpointField(value);
  if (!resolved) {
    throw new TypeError(`OneBot12 endpoint requires a non-empty ${field}`);
  }
  return resolved;
}

function optionalEndpointField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 判断是否为消息事件（type=message） */
export function isMessageEvent(
  ev: OneBot12Event,
): ev is OneBot12Event & { message_id: string; message?: OneBot12Segment[] } {
  return ev.type === 'message' && !!ev.message_id;
}

/** 从事件得到场景 id：私聊 user_id，群 group_id，频道 channel_id 或 guild_id:channel_id */
export function getChannelId(ev: OneBot12Event): string {
  if (ev.detail_type === 'private' && ev.user_id) return ev.user_id;
  if (ev.detail_type === 'group' && ev.group_id) return ev.group_id;
  if (ev.detail_type === 'channel' && ev.channel_id) {
    return ev.guild_id ? `${ev.guild_id}:${ev.channel_id}` : ev.channel_id;
  }
  return ev.user_id ?? ev.group_id ?? '';
}

/**
 * 入站归一化 → ConversationRef：`detail_type` 直映射 kind；channel 的 guild 容器
 * 进 `parent`（kind 'channel'）；私聊临时会话（private 事件携带 group_id）映射为
 * group 容器内的 private 会话。
 */
export function onebot12InboundConversation(endpointKey: string, ev: OneBot12Event): ConversationRef {
  const endpoint = { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey };
  if (ev.detail_type === 'group' && ev.group_id) {
    return { endpoint, kind: 'group', id: ev.group_id };
  }
  if (ev.detail_type === 'channel' && ev.channel_id) {
    return {
      endpoint,
      kind: 'channel',
      id: ev.channel_id,
      ...(ev.guild_id ? { parent: { kind: 'channel' as const, id: ev.guild_id } } : {}),
    };
  }
  return {
    endpoint,
    kind: 'private',
    id: ev.user_id ?? ev.group_id ?? '',
    ...(ev.detail_type === 'private' && ev.group_id
      ? { parent: { kind: 'group' as const, id: ev.group_id } }
      : {}),
  };
}

/** Build inbound text for OutboundMessageService.receive */
export function formatInboundContent(ev: OneBot12Event): string {
  if (Array.isArray(ev.message)) {
    return ev.message
      .map((seg) => (seg.type === 'text' ? String(seg.data?.text ?? '') : ''))
      .join('');
  }
  return typeof ev.alt_message === 'string'
    ? stripMediaPlaceholders(ev.alt_message).trim()
    : '';
}

function stripMediaPlaceholders(input: string): string {
  const mediaNames = ['image', 'audio', 'video', 'file'];
  let result = '';
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf('[', cursor);
    if (start < 0) return result + input.slice(cursor);
    const end = input.indexOf(']', start + 1);
    if (end < 0) return result + input.slice(cursor);
    result += input.slice(cursor, start);
    const placeholder = input.slice(start + 1, end).toLowerCase();
    if (!mediaNames.some((name) => placeholder.includes(name))) {
      result += input.slice(start, end + 1);
    }
    cursor = end + 1;
  }
  return result;
}

/**
 * Runtime Message sender 必须是用户 ID（agent bridge 以 sender 与 endpointMaster 比对）。
 * 显示名经 {@link senderNickname} 放入 metadata.nickname。
 */
export function senderUserId(ev: OneBot12Event): string {
  return ev.user_id ?? '';
}

/** 事件携带的发送者显示名（`user.name` / `qq.nickname`），没有则返回 undefined。 */
export function senderNickname(ev: OneBot12Event): string | undefined {
  const record = ev as Record<string, unknown>;
  const name = record['user.name'] ?? record['qq.nickname'];
  if (typeof name === 'string' && name) return name;
  return undefined;
}

/**
 * 判断入站消息是否 @ 了本机：OneBot12 提及段为 `{type:'mention', data:{user_id}}`，
 * 目标 user_id 等于事件 self.user_id（self 为 {platform, user_id} 对象）时视为提及。
 * 新 Plugin Runtime 的 Message.content 为纯文本，mention 信息只能经 metadata.mentioned 传递。
 */
export function isBotMentioned(ev: OneBot12Event): boolean {
  const selfId = ev.self?.user_id;
  if (!selfId || !Array.isArray(ev.message)) return false;
  return ev.message.some(
    (seg) => seg.type === 'mention' && String(seg.data?.['user_id'] ?? '') === selfId,
  );
}

/** 提取入站消息中的回复引用 message_id。 */
export function extractQuoteId(ev: OneBot12Event): string | undefined {
  if (!Array.isArray(ev.message)) return undefined;
  for (const seg of ev.message) {
    if (seg?.type === 'reply') {
      const id = seg.data?.['message_id'] ?? seg.data?.['id'];
      if (id != null && String(id).trim() !== '') return String(id);
    }
  }
  return undefined;
}

/** OneBot 12 携带媒体的段类型。 */
const ONEBOT12_MEDIA_TYPES = new Set(['image', 'voice', 'audio', 'video', 'file']);

/** 媒体段 data 里的 canonical 字段，归一后不重复进 wire。 */
const MEDIA_DATA_SKIP_KEYS = new Set(['media', 'alt', 'mime_type']);

/**
 * canonical MediaRef → OneBot 12 媒体字段（扩展字段降级形状）。
 * spec 正式投递形状是 `file_id`（先 upload_file 物化，见
 * {@link uploadOneBot12MediaSegments}）；上传失败时按常见扩展字段
 * 降级输出：url → `url`、base64 → `data`、本地路径 → `path`；
 * kind=file（平台不透明引用）直接按 `file_id` 复投。
 */
export function mediaRefToOneBot12Fields(media: MediaRef): Record<string, unknown> {
  if (media.kind === 'file') {
    return { file_id: media.value };
  }
  if (media.kind === 'base64') {
    const value = media.value.startsWith('base64://')
      ? media.value.slice('base64://'.length)
      : media.value;
    return { data: value };
  }
  if (media.kind === 'path') {
    return { path: media.value.startsWith('file://') ? media.value.slice('file://'.length) : media.value };
  }
  return { url: media.value };
}

function oneBot12MediaExtra(data: Record<string, unknown>): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!MEDIA_DATA_SKIP_KEYS.has(key)) extra[key] = value;
  }
  return extra;
}

function oneBot12MediaSegment(
  type: string,
  data: Record<string, unknown>,
): OneBot12Segment | null {
  // 已物化为 file_id 的段是 spec 正式形状，原样透传。
  if (typeof data.file_id === 'string' && data.file_id) return { type, data };
  // canonical MediaRef 唯一来源（中央 normalizeOutboundPayload 已保证 canonical）
  const media = isMediaRef(data.media) ? data.media : undefined;
  if (!media) {
    logger.warn(formatCompact({
      op: 'onebot12_outbound_media_dropped',
      type,
      reason: 'missing_media_ref',
    }));
    return null;
  }
  return { type, data: { ...oneBot12MediaExtra(data), ...mediaRefToOneBot12Fields(media) } };
}

/**
 * canonical Segment → OneBot 12 数组段：
 * - mention → mention（`user_id: target`，`target: 'all'` → mention_all）；
 * - reply（`message_id`）→ reply（`message_id`）；
 * - image / voice / audio / video / file 的 MediaRef → url/data/path/file_id 字段，
 *   无 canonical MediaRef 的媒体段 warn 后丢弃（返回 null）；
 * - 其余（已是 wire 形状的段、平台扩展段）原样透传。
 */
function canonicalToOneBotSegment(segment: OneBot12WireSegment): OneBot12Segment | null {
  const data = segment.data ?? {};
  switch (segment.type) {
    case 'mention': {
      const target = data.target ?? data.user_id ?? data.id;
      if (target == null) return { type: segment.type, data };
      if (String(target) === 'all') return { type: 'mention_all', data: {} };
      return { type: 'mention', data: { user_id: String(target) } };
    }
    case 'reply': {
      const messageId = data.message_id ?? data.id;
      if (messageId == null) return { type: segment.type, data };
      return { type: 'reply', data: { message_id: String(messageId) } };
    }
    default:
      if (ONEBOT12_MEDIA_TYPES.has(segment.type)) {
        return oneBot12MediaSegment(segment.type, data);
      }
      return { type: segment.type, data };
  }
}

/**
 * Wire-encode an already-rendered outbound payload into OneBot 12 message segments.
 * 入参假定已经 core `normalizeOutboundPayload` 归一为 canonical Segment[]；
 * 媒体段只认 `data.media`（canonical MediaRef），无 MediaRef 的媒体段 warn 后丢弃。
 */
export function formatOutboundSegments(payload: unknown): OneBot12Segment[] {
  if (typeof payload === 'string') {
    return [{ type: 'text', data: { text: payload } }];
  }

  const items: Array<string | OneBot12WireSegment> = Array.isArray(payload)
    ? payload as Array<string | OneBot12WireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as OneBot12WireSegment]
      : [];

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    return [{ type: 'text', data: { text } }];
  }

  const segs: OneBot12Segment[] = [];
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

/** 端点动作调用签名（WS echo 请求 / webhook api_url HTTP）。 */
export type OneBot12CallAction = (
  action: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

/** upload_file 文件名：优先段 data.name/filename，URL/路径取 basename，再按 mime 给默认名。 */
export interface OneBot12MediaSource {
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly media: MediaRef;
}
function oneBot12UploadName({ type, data, media }: OneBot12MediaSource): string {
  const named = data.name ?? data.filename;
  if (typeof named === 'string' && named) return named;
  if (media.kind === 'url') {
    try {
      const base = new URL(media.value).pathname.split('/').filter(Boolean).pop();
      if (base) return base;
    } catch {
      /* ignore */
    }
  }
  if (media.kind === 'path') {
    const base = media.value.split(/[\\/]/).filter(Boolean).pop();
    if (base) return base;
  }
  const ext = media.mime_type?.split('/')[1]?.split(';')[0];
  return `${type}.${ext || 'bin'}`;
}

/** canonical MediaRef → OB12 `upload_file` 动作参数（spec: type url/path/data）。 */
export function mediaRefToOneBot12UploadParams(source: OneBot12MediaSource): Record<string, unknown> | undefined {
  const { media } = source;
  const name = oneBot12UploadName(source);
  if (media.kind === 'url') return { type: 'url', name, url: media.value };
  if (media.kind === 'path') {
    const path = media.value.startsWith('file://') ? media.value.slice('file://'.length) : media.value;
    return { type: 'path', name, path };
  }
  if (media.kind === 'base64') {
    const value = media.value.startsWith('base64://')
      ? media.value.slice('base64://'.length)
      : media.value;
    return { type: 'data', name, data: value };
  }
  return undefined;
}

async function uploadOneMediaSegment(
  item: unknown,
  request: OneBot12MediaUpload,
): Promise<unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const segment = item as OneBot12WireSegment;
  if (typeof segment.type !== 'string' || !ONEBOT12_MEDIA_TYPES.has(segment.type)) return item;
  const data = segment.data ?? {};
  if (typeof data.file_id === 'string' && data.file_id) return item;
  // canonical MediaRef 唯一来源；无 MediaRef 的段原样保留，由
  // formatOutboundSegments warn 后丢弃。
  const media = isMediaRef(data.media) ? data.media : undefined;
  if (!media) return item;
  // kind=file：平台不透明引用（OB12 file_id 复投），直接物化为 file_id。
  if (media.kind === 'file') {
    return { type: segment.type, data: { ...oneBot12MediaExtra(data), file_id: media.value } };
  }
  const params = mediaRefToOneBot12UploadParams({ type: segment.type, data, media });
  if (!params) return item;
  try {
    const result = await request.callAction('upload_file', params) as { file_id?: unknown } | undefined;
    if (result && typeof result.file_id === 'string' && result.file_id) {
      return { type: segment.type, data: { ...oneBot12MediaExtra(data), file_id: result.file_id } };
    }
    throw new Error('upload_file 响应缺少 file_id');
  } catch (error) {
    if (request.signal?.aborted) throw error;
    // 上传失败降级：保留原段，由 formatOutboundSegments 走扩展字段（url/data/path）
    request.onUploadFailed?.(error);
    return item;
  }
}

/**
 * 出站媒体段物化：image/voice/audio/video/file 段的 MediaRef（url/base64/path）
 * 先经 `upload_file` 换 file_id（spec 正式投递形状），再交给
 * {@link formatOutboundSegments} 编码；kind=file 的 MediaRef 直接按 file_id 复投。
 * 上传失败保留原段（降级扩展字段透传）并回调 onUploadFailed。
 */
export interface OneBot12MediaUpload {
  readonly payload: unknown;
  readonly callAction: OneBot12CallAction;
  readonly signal?: AbortSignal;
  readonly onUploadFailed?: (error: unknown) => void;
}
export async function uploadOneBot12MediaSegments(request: OneBot12MediaUpload): Promise<unknown> {
  if (Array.isArray(request.payload)) {
    return Promise.all(request.payload.map(item => uploadOneMediaSegment(item, request)));
  }
  return uploadOneMediaSegment(request.payload, request);
}

/**
 * 结构化会话 → OB12 `send_message` 动作参数：kind 直映射 detail_type；
 * channel 的 guild 容器取自 `conversation.parent`（kind 'channel'）。
 */
export function buildSendMessageParams(
  conversation: ConversationRef,
  message: OneBot12Segment[],
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    message,
    detail_type: conversation.kind,
  };
  if (conversation.kind === 'private') {
    params.user_id = conversation.id;
  } else if (conversation.kind === 'group') {
    params.group_id = conversation.id;
  } else {
    params.channel_id = conversation.id;
    if (conversation.parent?.kind === 'channel') params.guild_id = conversation.parent.id;
  }
  return params;
}

/**
 * 向 OneBot 实现发送动作请求（HTTP POST），返回动作响应。
 * 供 webhook 出站与纯协议测试使用；WS 路径走 WebSocket echo 请求。
 */
export interface OneBot12HttpRequest extends OneBot12HttpOptions {
  readonly action: string;
  readonly params?: Record<string, unknown>;
  readonly echo?: string;
}
/** HTTP owns submission evidence and cancellation for both SDK and framework callers. */
export async function callOneBot12Action(request: OneBot12HttpRequest): Promise<OneBot12ActionResponse> {
  if (request.signal?.aborted) throw new EndpointDeliveryError('endpoint_inactive', 'Endpoint operation cancelled', 'not_sent');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (request.access_token) headers.Authorization = `Bearer ${request.access_token}`;
  const body: OneBot12ActionRequest = { action: request.action, params: request.params ?? {}, self: request.self,
    ...(request.echo !== undefined ? { echo: request.echo } : {}) };
  try {
    const response = await fetch(request.url, { method: 'POST', headers, body: JSON.stringify(body),
      signal: request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    const text = await response.text();
    if (response.status === 401) throw new EndpointDeliveryError('platform_rejected', `OneBot12 鉴权失败: ${text}`, 'rejected');
    if (response.status !== 200) throw new EndpointDeliveryError('endpoint_http_failed', `OneBot12 HTTP ${response.status}: ${text}`, 'unknown');
    let data: OneBot12ActionResponse;
    try { data = JSON.parse(text) as OneBot12ActionResponse; }
    catch { throw new EndpointDeliveryError('delivery_unconfirmed', `OneBot12 无效响应: ${text.slice(0, 200)}`, 'unknown'); }
    readOnebot12Response(data);
    return data;
  } catch (cause) {
    if (cause instanceof EndpointDeliveryError) throw cause;
    throw endpointUnreachableError(cause) ?? new EndpointDeliveryError(request.signal?.aborted ? 'endpoint_inactive' : 'endpoint_transport_failed',
      cause instanceof Error ? cause.message : String(cause), 'unknown', { cause });
  }
}

/** Build WS connect URL + headers (access_token via Bearer + query). */
export function buildWsConnectOptions(config: OneBot12WsConfig): {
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

/** Route only the explicitly selected bot; service-wide frames carry no account authority. */
export function matchesOneBot12Self(config: Pick<OneBot12ConfigBase, 'platform' | 'userId'>,
  event: OneBot12Event): event is OneBot12Event & { readonly self: OneBot12Self } {
  return event.self?.platform === config.platform && event.self?.user_id === config.userId;
}

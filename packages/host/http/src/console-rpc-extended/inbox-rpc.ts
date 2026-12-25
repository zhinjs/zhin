import type { ConsoleRpcExtendedCtx, EndpointManagementPort, ExtendedRpcResult, InboxModel, InboxSelection } from './contracts.js';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { isDatabaseBusyError, rpcFailure } from '../database-busy.js';
import {
  boundedIntegerField, boolField, errorMessage, numArrayField, numField, optionalNum,
  strField, withLiveEndpoint,
} from './rpc-values.js';
import { channelFromStoredRow, normalizeParent } from './endpoint-rpc.js';

export const TABLE_MESSAGE = 'unified_inbox_message';
export const TABLE_REQUEST = 'unified_inbox_request';
export const TABLE_NOTICE = 'unified_inbox_notice';
export const TABLE_REACTION = 'unified_inbox_reaction';
/** Reaction facts replayed per conversation page (newest kept when a chat has more). */
const MAX_REACTION_ROWS = 5000;
const MAX_REACTION_ACTORS = 20;
const MAX_INBOX_OFFSET = 10_000;
const CONSUMED_NOT_WIRED =
  '收件箱已读标记未接线：unified_inbox_request/notice 表未注册或 DatabaseHost 未启动';

const logger = getLogger('console');

function getInboxModel(ctx: ConsoleRpcExtendedCtx, table: string): InboxModel | undefined {
  const model = ctx.databaseHost?.models?.get(table) as InboxModel | undefined;
  if (!model || typeof model.select !== 'function') return undefined;
  return model;
}

async function readInboxRows(
  ctx: ConsoleRpcExtendedCtx,
  table: string,
  where: Record<string, unknown>,
  options?: {
    /** DB 侧排序下推（模型不支持时由调用方内存排序兜底）。 */
    orderBy?: { field: string; direction?: 'ASC' | 'DESC' };
    /** DB 侧 limit 下推（模型不支持时由调用方内存分页兜底）。 */
    limit?: number;
    /** DB 侧 offset 下推（模型不支持时由调用方内存分页兜底）。 */
    offset?: number;
  },
): Promise<{ rows: Record<string, unknown>[]; enabled: boolean; offsetApplied: boolean }> {
  const model = getInboxModel(ctx, table);
  if (!model) return { rows: [], enabled: false, offsetApplied: false };
  try {
    let selection: InboxSelection = model.select().where(where);
    let orderApplied = options?.orderBy == null;
    if (options?.orderBy && typeof selection.orderBy === 'function') {
      selection = selection.orderBy(options.orderBy.field, options.orderBy.direction ?? 'DESC');
      orderApplied = true;
    }
    const offset = options?.offset ?? 0;
    const offsetSelection = orderApplied ? selection.offset : undefined;
    const canApplyOffset = typeof offsetSelection === 'function';
    const offsetApplied = offset === 0 || canApplyOffset;
    if (offset > 0 && canApplyOffset) {
      selection = offsetSelection.call(selection, offset);
    }
    if (options?.limit != null && orderApplied && typeof selection.limit === 'function') {
      selection = selection.limit(options.limit + (offsetApplied ? 0 : offset));
    }
    const rows = await selection;
    return { rows: Array.isArray(rows) ? rows : [], enabled: true, offsetApplied };
  } catch (error) {
    // 数据库忙不是「收件箱未启用」：交给 RPC 路由回 503 database_busy。
    if (isDatabaseBusyError(error)) throw error;
    // 表未创建 / 方言未启动等场景降级为空，不向上抛。
    return { rows: [], enabled: false, offsetApplied: false };
  }
}

export async function listInbox(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
  table: string,
  key: 'requests' | 'notices',
  mapRow: (row: Record<string, unknown>) => Record<string, unknown>,
): Promise<ExtendedRpcResult> {
  const adapter = strField(d, 'adapter');
  const endpointKey = strField(d, 'endpointKey');
  if (!adapter || !endpointKey) return { error: 'adapter and endpointKey are required' };
  const limit = boundedIntegerField(d, 30, 1, 100, 'limit');
  const offset = boundedIntegerField(d, 0, 0, MAX_INBOX_OFFSET, 'offset');
  const unreadOnly = table === TABLE_NOTICE
    && boolField(d, false, 'unreadOnly');
  const { rows, enabled, offsetApplied } = await readInboxRows(ctx, table, {
    adapter,
    endpoint_id: endpointKey,
    ...(unreadOnly ? { consumed: 0 } : {}),
  }, {
    // sort/limit 下推到 DB 侧（内存 sort/slice 保留，作为无下推能力模型的兜底）
    orderBy: { field: 'created_at', direction: 'DESC' },
    limit,
    offset,
  });
  const sorted = rows
    .slice()
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(offsetApplied ? 0 : offset, (offsetApplied ? 0 : offset) + limit)
    .map(mapRow);
  return { data: { [key]: sorted, inboxEnabled: enabled } };
}

/** request.list —— 优先 live EndpointManagement.listRequests；否则回退 unified_inbox_request。 */
export async function listPendingRequests(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const adapter = strField(d, 'adapter');
  const endpointKey = strField(d, 'endpointKey');
  if (!adapter || !endpointKey) return { error: 'adapter and endpointKey are required' };

  if (ctx.withEndpointManagement) {
    try {
      const live = await ctx.withEndpointManagement(adapter, endpointKey, async (management) => {
        if (!management.listRequests) return undefined;
        const pending = await management.listRequests();
        const requests = pending.map((row) => mapRequestRow({
          platform_request_id: row.platform_request_id,
          type: row.type,
          scene_type: row.scene_type ?? null,
          scene_id: row.scene_id,
          sub_type: row.sub_type ?? null,
          actor_id: row.actor_id,
          actor_name: row.actor_name ?? null,
          comment: row.comment ?? null,
          created_at: row.created_at,
          resolved: 0,
        }));
        return { data: { requests, inboxEnabled: false, source: 'endpoint' } };
      });
      if (live) return live;
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }

  const { rows, enabled } = await readInboxRows(ctx, TABLE_REQUEST, {
    adapter,
    endpoint_id: endpointKey,
  }, {
    orderBy: { field: 'created_at', direction: 'ASC' },
  });
  const requests = rows
    .filter((row) => Number(row.resolved ?? 0) === 0)
    .sort((a, b) => Number(a.created_at ?? 0) - Number(b.created_at ?? 0))
    .map(mapRequestRow);
  return { data: { requests, inboxEnabled: enabled, source: 'inbox' } };
}

/** Row ids are 32-bit on PostgreSQL; comparing with a larger number fails there. */
const MAX_ROW_ID = 2_147_483_647;

/** `column < cursor` for an integer column; a cursor beyond every stored value adds no condition. */
function cursorCondition(column: string, cursor: number | undefined, max: number): Record<string, unknown> {
  if (cursor == null || cursor > max) return {};
  return { [column]: { $lt: Math.ceil(cursor) } };
}

export async function listInboxMessages(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const adapter = strField(d, 'adapter');
  const endpointKey = strField(d, 'endpointKey');
  const channelId = strField(d, 'channelId');
  const channelType = strField(d, 'channelType');
  if (!adapter || !endpointKey || !channelId || !channelType) {
    return { error: 'adapter, endpointKey, channelId, and channelType are required' };
  }
  const limit = boundedIntegerField(d, 50, 1, 100, 'limit');
  const beforeTs = optionalNum(d, 'beforeTs');
  const beforeId = optionalNum(d, 'beforeId');
  const parent = normalizeParent(d.parent);

  const where: Record<string, unknown> = {
    adapter,
    endpoint_id: endpointKey,
    channel_id: channelId,
    channel_type: channelType,
  };
  if (parent) {
    where.channel_parent_type = parent.type;
    where.channel_parent_id = parent.id;
  }
  // 只读这一页：会话历史没有上限，整段读出会随消息量变慢。下面的内存过滤 / 排序 / 截断是无下推能力模型的兜底。
  const { rows, enabled } = await readInboxRows(ctx, TABLE_MESSAGE, {
    ...where,
    ...cursorCondition('created_at', beforeTs, Number.MAX_SAFE_INTEGER),
    ...cursorCondition('id', beforeId, MAX_ROW_ID),
  }, {
    orderBy: { field: 'created_at', direction: 'DESC' },
    limit,
  });
  const rawMessages = rows
    .filter((row) => (beforeTs == null || Number(row.created_at ?? 0) < beforeTs)
      && (beforeId == null || Number(row.id ?? 0) < beforeId))
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(0, limit)
    .map(mapMessageRow);
  const enriched = await enrichReplySegments(rawMessages, rows, where, ctx);
  const messages = await attachReactions(enriched, where, ctx);
  return { data: { messages, inboxEnabled: enabled } };
}

export interface InboxMessageReaction {
  readonly emoji: string;
  readonly count: number;
  /** Who reacted (first {@link MAX_REACTION_ACTORS}); the account itself is its endpoint name. */
  readonly actors: readonly Readonly<{ id: string; name?: string }>[];
}

/**
 * Replays `unified_inbox_reaction` facts (oldest first) into each message's current reactions:
 * one actor counts once per emoji, a removal takes that actor's reaction back.
 */
export function foldInboxReactions(
  rows: readonly Record<string, unknown>[],
  messageIds: ReadonlySet<string>,
): Map<string, InboxMessageReaction[]> {
  const byMessage = new Map<string, Map<string, Map<string, { id: string; name?: string } | null>>>();
  const ordered = rows.slice().sort((a, b) =>
    Number(a.created_at ?? 0) - Number(b.created_at ?? 0) || Number(a.id ?? 0) - Number(b.id ?? 0));
  for (const row of ordered) {
    const messageId = row.platform_message_id != null ? String(row.platform_message_id) : '';
    const emoji = row.reaction != null ? String(row.reaction) : '';
    if (!messageId || !emoji || !messageIds.has(messageId)) continue;
    let emojis = byMessage.get(messageId);
    if (!emojis) byMessage.set(messageId, emojis = new Map());
    let actors = emojis.get(emoji);
    const actorId = row.actor_id != null && String(row.actor_id) !== '' ? String(row.actor_id) : '';
    if (row.operation === 'removed') {
      if (!actors) continue;
      if (actorId) actors.delete(actorId);
      else {
        // Someone unknown took a reaction back: drop one anonymous count.
        const anonymous = [...actors.keys()].find((key) => key.startsWith('\0'));
        if (anonymous) actors.delete(anonymous);
      }
      if (actors.size === 0) emojis.delete(emoji);
      continue;
    }
    if (!actors) emojis.set(emoji, actors = new Map());
    const name = row.actor_name != null && String(row.actor_name) !== ''
      ? String(row.actor_name)
      : actorId ? actors.get(actorId)?.name : undefined;
    if (actorId) actors.set(actorId, { id: actorId, ...(name ? { name } : {}) });
    else actors.set(`\0${String(row.id ?? actors.size)}`, null);
  }
  const result = new Map<string, InboxMessageReaction[]>();
  for (const [messageId, emojis] of byMessage) {
    const reactions = [...emojis].map(([emoji, actors]) => ({
      emoji,
      count: actors.size,
      actors: [...actors.values()].filter((actor) => actor !== null).slice(0, MAX_REACTION_ACTORS),
    }));
    if (reactions.length > 0) result.set(messageId, reactions);
  }
  return result;
}

async function attachReactions(
  messages: Record<string, unknown>[],
  conversationWhere: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<Record<string, unknown>[]> {
  const ids = new Set(messages
    .map((message) => message.platformMessageId != null ? String(message.platformMessageId) : '')
    .filter(Boolean));
  if (ids.size === 0) return messages;
  const { rows } = await readInboxRows(ctx, TABLE_REACTION, conversationWhere, {
    orderBy: { field: 'created_at', direction: 'DESC' },
    limit: MAX_REACTION_ROWS,
  });
  if (rows.length === 0) return messages;
  const reactions = foldInboxReactions(rows.slice(0, MAX_REACTION_ROWS), ids);
  if (reactions.size === 0) return messages;
  return messages.map((message) => {
    const list = reactions.get(String(message.platformMessageId ?? ''));
    return list ? { ...message, reactions: list } : message;
  });
}

interface ReplyContextSummary {
  readonly senderName?: string;
  readonly summary?: string;
}

const MAX_REPLY_ENRICH_SUMMARY_CHARS = 200;
/** One page holds at most 100 messages. */
const MAX_REPLY_ENRICH_DB_LOOKUPS = 100;

function extractReplySummaryFromRow(row: Record<string, unknown>): ReplyContextSummary {
  const rawSenderName = row.sender_name != null ? String(row.sender_name).trim() : '';
  const rawSenderId = row.sender_id != null ? String(row.sender_id).trim() : '';
  const senderName = rawSenderName || rawSenderId || undefined;
  let summary = typeof row.content === 'string' && row.content.trim()
    ? row.content.trim().slice(0, MAX_REPLY_ENRICH_SUMMARY_CHARS)
    : undefined;
  if (!summary) {
    const observation = readMessageObservation(row.raw);
    const segments = Array.isArray(observation.segments) ? observation.segments : undefined;
    if (segments) {
      const textParts: string[] = [];
      for (const seg of segments) {
        if (!isStoredSegment(seg)) continue;
        const segData = seg.data as Record<string, unknown>;
        if (seg.type === 'text' && typeof segData.text === 'string' && segData.text.trim()) {
          textParts.push(segData.text.trim());
        } else if (seg.type === 'share' && typeof segData.title === 'string' && segData.title.trim()) {
          textParts.push(segData.title.trim());
        }
      }
      if (textParts.length > 0) {
        summary = textParts.join(' ').slice(0, MAX_REPLY_ENRICH_SUMMARY_CHARS);
      }
    }
  }
  return {
    ...(senderName ? { senderName } : {}),
    ...(summary ? { summary } : {}),
  };
}

function indexReplySummaries(rows: readonly Record<string, unknown>[]): Map<string, ReplyContextSummary> {
  const index = new Map<string, ReplyContextSummary>();
  for (const row of rows) {
    const info = extractReplySummaryFromRow(row);
    if (!info.senderName && !info.summary) continue;
    const platformId = row.platform_message_id != null ? String(row.platform_message_id).trim() : '';
    if (platformId && !index.has(platformId)) {
      index.set(platformId, info);
    }
    const rowId = row.id != null ? String(row.id).trim() : '';
    if (rowId && !index.has(rowId)) {
      index.set(rowId, info);
    }
  }
  return index;
}

async function enrichReplySegments(
  messages: Record<string, unknown>[],
  loadedRows: readonly Record<string, unknown>[],
  conversationWhere: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<Record<string, unknown>[]> {
  const neededIds = new Set<string>();
  for (const msg of messages) {
    const segments = msg.segments;
    if (!Array.isArray(segments)) continue;
    for (const seg of segments) {
      if (!isStoredSegment(seg) || seg.type !== 'reply') continue;
      const data = seg.data as Record<string, unknown>;
      const replyId = typeof data.message_id === 'string' ? data.message_id.trim() : '';
      const hasSender = typeof data.senderName === 'string' && data.senderName.trim().length > 0;
      const hasSummary = typeof data.summary === 'string' && data.summary.trim().length > 0;
      if (replyId && (!hasSender || !hasSummary)) {
        neededIds.add(replyId);
      }
    }
  }
  if (neededIds.size === 0) return messages;

  const index = indexReplySummaries(loadedRows);
  const missingIds = [...neededIds].filter((id) => !index.has(id)).slice(0, MAX_REPLY_ENRICH_DB_LOOKUPS);
  if (missingIds.length > 0) {
    await Promise.all(missingIds.map(async (replyId) => {
      const lookup = async (condition: Record<string, unknown>) => (await readInboxRows(ctx, TABLE_MESSAGE, {
        ...conversationWhere,
        ...condition,
      }, { orderBy: { field: 'created_at', direction: 'DESC' }, limit: 1 })).rows[0];
      const rowId = /^[1-9]\d*$/u.test(replyId) ? Number(replyId) : undefined;
      // A reply may also name the inbox row itself, as `indexReplySummaries` allows.
      const matched = await lookup({ platform_message_id: replyId })
        ?? (rowId !== undefined && rowId <= MAX_ROW_ID ? await lookup({ id: rowId }) : undefined);
      if (!matched) return;
      const info = extractReplySummaryFromRow(matched);
      if (info.senderName || info.summary) {
        index.set(replyId, info);
      }
    }));
  }

  return messages.map((msg) => {
    const segments = msg.segments;
    if (!Array.isArray(segments)) return msg;
    let changed = false;
    const nextSegments = segments.map((seg) => {
      if (!isStoredSegment(seg) || seg.type !== 'reply') return seg;
      const data = seg.data as Record<string, unknown>;
      const replyId = typeof data.message_id === 'string' ? data.message_id.trim() : '';
      if (!replyId) return seg;
      const ref = index.get(replyId);
      if (!ref) return seg;
      const hasSender = typeof data.senderName === 'string' && data.senderName.trim().length > 0;
      const hasSummary = typeof data.summary === 'string' && data.summary.trim().length > 0;
      const addSender = !hasSender && ref.senderName;
      const addSummary = !hasSummary && ref.summary;
      if (!addSender && !addSummary) return seg;
      changed = true;
      return {
        ...seg,
        data: {
          ...data,
          ...(addSender ? { senderName: ref.senderName } : {}),
          ...(addSummary ? { summary: ref.summary } : {}),
        },
      };
    });
    return changed ? { ...msg, segments: nextSegments } : msg;
  });
}

/**
 * Cross-endpoint recent inbox used by paired Mobile Console clients.
 * Unlike endpoint-detail `inbox.messages`, every row carries its complete
 * routable address so selecting a conversation can safely call
 * `endpoint.send_message` through the Device Protocol write allowlist.
 */
export async function listRecentInboxMessages(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const limit = boundedIntegerField(d, 50, 1, 100, 'limit');
  const [messagePage, requestPage] = await Promise.all([
    readInboxRows(ctx, TABLE_MESSAGE, {}, {
      orderBy: {field: 'created_at', direction: 'DESC'}, limit,
    }),
    readInboxRows(ctx, TABLE_REQUEST, {resolved: 0}, {
      orderBy: {field: 'created_at', direction: 'DESC'}, limit,
    }),
  ]);
  const messages = messagePage.rows
    .slice()
    .sort((left, right) => Number(right.created_at ?? 0) - Number(left.created_at ?? 0))
    .slice(0, limit)
    .map(row => ({
      ...mapMessageRow(row),
      adapter: String(row.adapter ?? ''),
      endpointKey: String(row.endpoint_id ?? ''),
    }));
  const requests = requestPage.rows
    .filter(row => Number(row.resolved ?? 0) === 0)
    .slice()
    .sort((left, right) => Number(right.created_at ?? 0) - Number(left.created_at ?? 0))
    .slice(0, limit)
    .map(row => ({
      ...mapRequestRow(row),
      adapter: String(row.adapter ?? ''),
      endpointKey: String(row.endpoint_id ?? ''),
    }));
  return {data: {messages, requests, inboxEnabled: messagePage.enabled || requestPage.enabled}};
}

export function mapRequestRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    platformRequestId: row.platform_request_id,
    type: row.type,
    subType: row.sub_type ?? undefined,
    actor: actorFromStoredRow(row, 'actor'),
    comment: row.comment ?? undefined,
    channel: {
      id: String(row.scene_id ?? ''),
      type: String(row.scene_type ?? ''),
    },
    timestamp: row.created_at,
    resolved: Boolean(row.resolved),
    resolvedAt: row.resolved_at ?? undefined,
  };
}

export function mapNoticeRow(row: Record<string, unknown>): Record<string, unknown> {
  const actorId = row.actor_id ?? undefined;
  const actorName = row.actor_name ?? undefined;
  const sceneId = String(row.scene_id ?? '');
  const sceneType = row.scene_type == null ? undefined : String(row.scene_type);
  return {
    id: row.id,
    platformNoticeId: row.platform_notice_id,
    noticeType: row.type,
    channel: { id: sceneId, type: sceneType ?? '' },
    subType: row.sub_type ?? undefined,
    ...(actorId == null ? {} : {operator: {id: String(actorId), ...(actorName == null ? {} : {name: String(actorName)})}}),
    ...(row.target_id == null ? {} : {target: {
      id: String(row.target_id),
      ...(row.target_name == null ? {} : {name: String(row.target_name)}),
    }}),
    payload: row.payload,
    timestamp: row.created_at,
    consumed: Boolean(row.consumed),
    consumedAt: row.consumed_at ?? undefined,
  };
}

function mapMessageRow(row: Record<string, unknown>): Record<string, unknown> {
  const observation = readMessageObservation(row.raw);
  return {
    id: row.id,
    platformMessageId: row.platform_message_id,
    sender: { ...actorFromStoredRow(row, 'sender'), ...storedSenderAvatar(row.sender_payload) },
    content: row.content,
    raw: row.raw,
    timestamp: row.created_at,
    channel: channelFromStoredRow(row),
    ...observation,
  };
}

function isStoredConversation(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const conversation = value as Record<string, unknown>;
  const endpoint = conversation.endpoint as Record<string, unknown> | null | undefined;
  if (!endpoint || typeof endpoint !== 'object'
    || typeof endpoint.id !== 'string' || typeof endpoint.adapter !== 'string'
    || typeof conversation.kind !== 'string' || typeof conversation.id !== 'string') return false;
  if (conversation.threadId !== undefined && typeof conversation.threadId !== 'string') return false;
  if (conversation.parent !== undefined) {
    const parent = conversation.parent as Record<string, unknown> | null;
    if (!parent || typeof parent !== 'object' || typeof parent.kind !== 'string' || typeof parent.id !== 'string') return false;
  }
  return true;
}

function isStoredSegment(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof (value as { type?: unknown }).type === 'string'
    && (value as { data?: unknown }).data
    && typeof (value as { data?: unknown }).data === 'object'
    && !Array.isArray((value as { data?: unknown }).data),
  );
}

/** Older rows have no observation; do not invent their direction or diagnostics. */
function readMessageObservation(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return {};
    const entry = value as Record<string, unknown>;
    if (entry.$console !== 'zhin.message-observation/1'
      || (entry.direction !== 'inbound' && entry.direction !== 'outbound')) return {};
    const segments = Array.isArray(entry.segments)
      ? entry.segments.filter(isStoredSegment)
      : undefined;
    return { direction: entry.direction,
      ...(isStoredConversation(entry.conversation) ? { conversation: entry.conversation } : {}),
      ...(entry.direction === 'outbound' && entry.rendering && typeof entry.rendering === 'object'
        ? { rendering: entry.rendering } : {}),
      ...(segments && segments.length > 0 ? { segments } : {}),
    };
  } catch { return {}; }
}

/** `sender_payload` holds `{ avatar }` (inbound rows since the avatar field); older rows hold `{}`. */
function storedSenderAvatar(payload: unknown): { avatar?: string } {
  if (typeof payload !== 'string' || payload.length < 3) return {};
  try {
    const value: unknown = JSON.parse(payload);
    const avatar = value && typeof value === 'object' ? (value as { avatar?: unknown }).avatar : undefined;
    return typeof avatar === 'string' && /^https?:\/\//iu.test(avatar) ? { avatar } : {};
  } catch { return {}; }
}

function actorFromStoredRow(
  row: Record<string, unknown>,
  field: 'actor' | 'sender',
): {id: string; name?: string} {
  const id = String(row[`${field}_id`] ?? '');
  const name = row[`${field}_name`];
  return name == null ? {id} : {id, name: String(name)};
}

// ---------------------------------------------------------------- consumed 标记

/**
 * request.consumed / notice.consumed —— 按行 id 置 consumed=1。
 * 表未注册（或 model 无 update）时保持"未接线"报错。
 */
export async function markInboxConsumed(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
  table: string,
): Promise<ExtendedRpcResult> {
  const ids = numArrayField(d, 'rowIds');
  if (ids.length === 0) return { error: 'rowIds is required' };
  const model = getInboxModel(ctx, table);
  if (!model || typeof model.update !== 'function') return { error: CONSUMED_NOT_WIRED };
  const now = Date.now();
  try {
    for (const id of ids) {
      await model.update({ consumed: 1, consumed_at: now }).where({ id });
    }
    return { data: { success: true, updated: ids.length } };
  } catch (error) {
    return rpcFailure(error);
  }
}

// ---------------------------------------------------------------- 请求审批

export async function actOnRequest(
  type: 'request.approve' | 'request.reject',
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const adapter = strField(d, 'adapter');
  const endpointKey = strField(d, 'endpointKey');
  const requestId = strField(d, 'platformRequestId');
  if (!adapter || !endpointKey || !requestId) {
    return { error: 'adapter, endpointKey, and platformRequestId are required' };
  }
  return withLiveEndpoint(ctx, adapter, endpointKey, async (management) => {
    const approve = type === 'request.approve';
    const method = approve ? management.approveRequest : management.rejectRequest;
    if (!method) {
      return {
        error: `请求审批未接线：当前平台（${adapter}）endpoint 不支持 ${approve ? 'approveRequest' : 'rejectRequest'}，` +
          '且新 Runtime 尚未挂载 pending request 注册表',
      };
    }
    const extra = approve
      ? strField(d, 'remark')
      : strField(d, 'reason');
    if (approve) await management.approveRequest!({ requestId, remark: extra || undefined });
    else await management.rejectRequest!({ requestId, reason: extra || undefined });
    const model = getInboxModel(ctx, TABLE_REQUEST);
    if (model && typeof model.update === 'function') {
      try {
        await model.update({resolved: 1, resolved_at: Date.now()}).where({
          adapter, endpoint_id: endpointKey, platform_request_id: requestId,
        });
      } catch (error) {
        // The platform already accepted the decision: a failed inbox write must not report it as undone.
        logger.warn(formatCompact({ op: 'console_request_resolve_failed', adapter, endpoint: endpointKey, error: errorMessage(error) }));
      }
    }
    return { data: { success: true } };
  });
}

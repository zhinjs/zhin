import type { DatabaseHost } from './database-host.js';
import { createToken } from './token.js';

/**
 * 统一收件箱（console endpoint-detail 消息历史/请求/通知视图）表定义与写入辅助。
 *
 * 本文件是这三张表列结构的 SSOT。request/notice 带 consumed/consumed_at 列，
 * 供 packages/host/http/src/console-rpc-extended/inbox-rpc.ts 的
 * request.consumed / notice.consumed 写路径使用。
 */
export const INBOX_TABLE_MESSAGE = 'unified_inbox_message';
export const INBOX_TABLE_REQUEST = 'unified_inbox_request';
export const INBOX_TABLE_NOTICE = 'unified_inbox_notice';
/** 消息表情回应的增删事实（按时间回放得出每条消息当前的回应）。 */
export const INBOX_TABLE_REACTION = 'unified_inbox_reaction';

export const INBOX_MESSAGE_QUERY_COLUMNS = {
  direction: { type: 'text', nullable: true },
  endpoint_capability_id: { type: 'text', nullable: true },
  endpoint_adapter_id: { type: 'text', nullable: true },
  thread_id: { type: 'text', nullable: true },
  query_version: { type: 'integer', nullable: true },
} as const;

export const INBOX_MESSAGE_DEFINITION: Record<string, unknown> = {
  ...INBOX_MESSAGE_QUERY_COLUMNS,
  id: { type: 'integer', primary: true, autoIncrement: true },
  adapter: { type: 'text', nullable: false },
  endpoint_id: { type: 'text', nullable: false },
  platform_message_id: { type: 'text', nullable: false },
  channel_id: { type: 'text', nullable: false },
  channel_type: { type: 'text', nullable: false },
  channel_name: { type: 'text', nullable: true },
  channel_parent_type: { type: 'text', nullable: true },
  channel_parent_id: { type: 'text', nullable: true },
  sender_id: { type: 'text', nullable: false },
  sender_name: { type: 'text', nullable: true },
  sender_payload: { type: 'text', nullable: false },
  content: { type: 'text', nullable: false },
  raw: { type: 'text', nullable: true },
  created_at: { type: 'bigint', nullable: false },
};

export const INBOX_REQUEST_DEFINITION: Record<string, unknown> = {
  id: { type: 'integer', primary: true, autoIncrement: true },
  adapter: { type: 'text', nullable: false },
  endpoint_id: { type: 'text', nullable: false },
  platform_request_id: { type: 'text', nullable: false },
  type: { type: 'text', nullable: false },
  scene_type: { type: 'text', nullable: true },
  scene_id: { type: 'text', nullable: false },
  sub_type: { type: 'text', nullable: true },
  actor_id: { type: 'text', nullable: false },
  actor_name: { type: 'text', nullable: true },
  comment: { type: 'text', nullable: true },
  created_at: { type: 'bigint', nullable: false },
  resolved: { type: 'integer', nullable: false, default: 0 },
  resolved_at: { type: 'bigint', nullable: true },
  consumed: { type: 'integer', nullable: false, default: 0 },
  consumed_at: { type: 'bigint', nullable: true },
};

export const INBOX_NOTICE_DEFINITION: Record<string, unknown> = {
  id: { type: 'integer', primary: true, autoIncrement: true },
  adapter: { type: 'text', nullable: false },
  endpoint_id: { type: 'text', nullable: false },
  platform_notice_id: { type: 'text', nullable: false },
  type: { type: 'text', nullable: false },
  scene_type: { type: 'text', nullable: true },
  scene_id: { type: 'text', nullable: false },
  sub_type: { type: 'text', nullable: true },
  actor_id: { type: 'text', nullable: true },
  actor_name: { type: 'text', nullable: true },
  target_id: { type: 'text', nullable: true },
  target_name: { type: 'text', nullable: true },
  payload: { type: 'text', nullable: false },
  created_at: { type: 'bigint', nullable: false },
  consumed: { type: 'integer', nullable: false, default: 0 },
  consumed_at: { type: 'bigint', nullable: true },
};

export const INBOX_REACTION_DEFINITION: Record<string, unknown> = {
  id: { type: 'integer', primary: true, autoIncrement: true },
  adapter: { type: 'text', nullable: false },
  endpoint_id: { type: 'text', nullable: false },
  channel_id: { type: 'text', nullable: false },
  channel_type: { type: 'text', nullable: false },
  channel_parent_type: { type: 'text', nullable: true },
  channel_parent_id: { type: 'text', nullable: true },
  platform_message_id: { type: 'text', nullable: false },
  actor_id: { type: 'text', nullable: true },
  actor_name: { type: 'text', nullable: true },
  reaction: { type: 'text', nullable: false },
  /** 'added' | 'removed' */
  operation: { type: 'text', nullable: false },
  created_at: { type: 'bigint', nullable: false },
};

export const INBOX_TABLE_DEFINITIONS: Readonly<Record<string, Record<string, unknown>>> =
  Object.freeze({
    [INBOX_TABLE_MESSAGE]: INBOX_MESSAGE_DEFINITION,
    [INBOX_TABLE_REQUEST]: INBOX_REQUEST_DEFINITION,
    [INBOX_TABLE_NOTICE]: INBOX_NOTICE_DEFINITION,
    [INBOX_TABLE_REACTION]: INBOX_REACTION_DEFINITION,
  });

/**
 * 在 DatabaseHost 上注册三张收件箱表（幂等：已定义或已启动的 host 跳过）。
 * 必须在 host.start() 之前调用（define 在 started 后会抛错）。
 */
export function defineInboxTables(
  host: Pick<DatabaseHost, 'define' | 'tables' | 'started'>,
): void {
  if (host.started) return;
  const existing = new Set(host.tables());
  for (const [name, definition] of Object.entries(INBOX_TABLE_DEFINITIONS)) {
    if (!existing.has(name)) host.define(name, definition);
  }
}

/**
 * 写一行收件箱记录；表未注册（或 host 未启动导致 model 缺失）时返回 false。
 * 写失败向上抛，由调用方决定降级策略。
 */
export async function insertInboxRow(
  host: Pick<DatabaseHost, 'models'>,
  table: string,
  row: Record<string, unknown>,
): Promise<boolean> {
  const model = host.models.get(table);
  if (!model) return false;
  await model.insert(row);
  return true;
}

/** Console SSE 事件 fan-out 的最小结构（@zhin.js/host-http ConsoleEventHub 满足该形状）。 */
export interface RuntimeEventPublisher {
  publish(type: string, data: unknown): void;
}

/**
 * Root 级事件发布口（console hub）。basic/cli console-api-installer 提供；
 * 适配器等插件经 CapabilityContext.use 解析后 publish endpoint:request/notice 等事件。
 */
export const runtimeEventPublisherToken = createToken<RuntimeEventPublisher>(
  'zhin.runtime.event-publisher',
  'Runtime event publisher (console SSE hub fan-out)',
);

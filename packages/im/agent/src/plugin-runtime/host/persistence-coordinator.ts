import { formatCompact, getLogger } from '@zhin.js/logger';
import { ensureDatabaseColumns, ensureDatabaseIndex, type StructuredDatabase } from '@zhin.js/database';
import {
  databaseRootHostToken,
  pruneRowsByAge,
  retryRelationalOperation,
  type DatabaseHost,
  type RootResourceInstaller,
} from '@zhin.js/kernel';
import {
  DatabaseEngagementJournal,
  ENGAGEMENT_EVENTS_TABLE,
  defineEngagementEventMigrationModel,
  defineEngagementEventModel,
  migrateEngagementEventIds,
  type EngagementJournalDatabase,
} from '@zhin.js/harness';
import { AGENT_MESSAGE_QUERY_MODEL, AGENT_SESSION_SOURCE_MODEL, agentMessageQueryFields, parseAgentMessageRow } from '@zhin.js/ai';
import { defineAiDatabaseModels, activateAiDatabaseStorage, AGENT_USAGE_TURN_MODEL, AGENT_USAGE_CALL_MODEL,
  DatabaseAgentUsageStore, agentUsageStoreToken, DatabaseScheduleJobStorage, SCHEDULE_JOB_MODEL, SCHEDULE_JOB_ADDED_COLUMNS, SCHEDULE_JOB_MIGRATION_MODEL,
  DatabaseScheduleHistoryRepository, SCHEDULE_RUN_MODEL, SCHEDULE_ATTEMPT_MODEL,
  AI_DECISION_EVENTS_TABLE, AI_SCENE_MEMBERS_TABLE, DEFAULT_DECISION_AUDIT_RETENTION_DAYS, DEFAULT_GROUP_RULE_RETENTION_DAYS } from '../index.js';
import {
  AGENT_TURN_CHECKPOINT_MODEL,
  AGENT_TURN_CHECKPOINT_TABLE,
  DatabaseTurnCheckpointStorage,
} from '../../turn/turn-checkpoint-store.js';
import type { AgentRuntimeFoundation } from './runtime-foundation.js';
import type { AgentHostAIConfig } from './config.js';

type Context = Parameters<RootResourceInstaller>[0];

function createHostEngagementJournalDatabase(database: DatabaseHost): EngagementJournalDatabase {
  const model = (table: string) => {
    const m = database.models.get(table);
    if (!m) throw new Error(`Database table '${table}' is not ready`);
    return m;
  };
  return {
    select: (table, fields) => model(table).select(...fields),
    insert: (table, row) => model(table).insert(row),
    delete: (table, condition) => model(table).delete().where(condition),
  };
}

/**
 * One-time `engagement_events` id split (#1250 b35). Runs in the background: a large journal on a
 * remote database takes longer than the gateway's ready timeout, and a killed start would never
 * finish it. Committed batches survive a stop or a crash; the next start continues. A failure is
 * logged and retried at the next start.
 */
export async function migrateProjectEngagementIds(database: DatabaseHost, signal?: AbortSignal): Promise<void> {
  try {
    const result = await retryRelationalOperation(() => migrateEngagementEventIds(database, { ...(signal ? { signal } : {}) }));
    if (result.status === 'applied' && result.splits.length > 0) {
      const parts = result.splits.reduce((sum, split) => sum + split.newIds.length, 0);
      getLogger('agent').info(formatCompact({ op: 'engagement_id_migration', status: 'applied', detail: `拆分了 ${result.splits.length} 个重复的协作 id（共 ${parts} 个 Engagement，${result.rows} 行）` }));
    }
  } catch (error) {
    if (signal?.aborted) return;
    getLogger('agent').warn(formatCompact({ op: 'engagement_id_migration', status: 'failed', detail: `协作 id 迁移失败，下次启动重试：${error instanceof Error ? error.message : String(error)}` }));
  }
}

/** MySQL TEXT needs (128); VARCHAR(64) id/run_id must stay unprefixed (ER_WRONG_SUB_KEY). */
export async function ensureScheduleHistoryIndexes(database: StructuredDatabase): Promise<void> {
  await ensureDatabaseIndex(database, 'agent_schedule_runs', 'agent_schedule_runs_job_time', [{ name: 'job_id', text: true }, { name: 'queued_at' }, { name: 'id' }]);
  await ensureDatabaseIndex(database, 'agent_schedule_runs', 'agent_schedule_runs_time', [{ name: 'queued_at' }, { name: 'id' }]);
  await ensureDatabaseIndex(database, 'agent_schedule_attempts', 'agent_schedule_attempts_run', [{ name: 'run_id' }, { name: 'number' }]);
}

/** Agent owns its storage and engagement journal retention. */
export function installAgentPersistence(context: Pick<Context, 'resources' | 'handoff' | 'lifecycle' | 'admission'>,
  foundation: AgentRuntimeFoundation, config: AgentHostAIConfig, pruneTraces?: () => Promise<unknown>, historyRetentionDays?: number): void {
  const { resources, handoff, lifecycle, admission } = context;
  const database = resources.has(databaseRootHostToken) ? resources.use(databaseRootHostToken) : undefined;
  const sessionsInDatabase = config.sessions?.useDatabase !== false;
  if (sessionsInDatabase && !database) throw new Error('ai.sessions.useDatabase requires the Database Root Host');
  if (!sessionsInDatabase && foundation.semanticMemory) throw new Error('ai.memory.semantic.enabled requires the Database Root Host');
  if (sessionsInDatabase) defineAiDatabaseModels((name, definition, options) => database!.define(name, definition, options));
  const sql = database && ['sqlite', 'mysql', 'pg'].includes(database.dialect);
  let usage: DatabaseAgentUsageStore | undefined;
  // ADR 0036 slice C: `ai.audit.retentionDays` (default 14) for `ai_decision_events`.
  const auditRetentionDays = Number(config.audit?.retentionDays ?? DEFAULT_DECISION_AUDIT_RETENTION_DAYS);
  if (!Number.isSafeInteger(auditRetentionDays) || auditRetentionDays <= 0) throw new TypeError('ai.audit.retentionDays must be a positive integer');
  const decisions = () => {
    const log = foundation.agent.getDecisionEvents?.();
    return log?.persistent ? log : undefined;
  };
  // ADR 0039 slice A: 终态群管规则按保留期 / 每群条数清理（启动 + 每小时）；失败只记日志。
  const pruneGroupRules = async () => {
    const rules = foundation.agent.getGroupRules?.();
    if (!rules?.persistent) return;
    await rules.prune(DEFAULT_GROUP_RULE_RETENTION_DAYS).catch(() => {
      getLogger('agent').warn(formatCompact({ op: 'group_rule_prune', status: 'failed', detail: '群管规则保留期清理失败' }));
    });
  };
  // ADR 0041 §6: 场景成员事实按保留期 / 每会话上限清理（启动 + 每 6 小时）；失败只记日志。
  const sceneFacts = () => foundation.agent.getUserProfiles?.()?.scenes;
  const pruneSceneFacts = async () => { await sceneFacts()?.prune(); };
  let stopSceneFactPruning = () => {};
  if (sql) {
    database.define('agent_schedule_jobs', SCHEDULE_JOB_MODEL, { addColumns: [...SCHEDULE_JOB_ADDED_COLUMNS] });
    database.define('agent_schedule_migration', SCHEDULE_JOB_MIGRATION_MODEL);
    database.define('agent_schedule_runs', SCHEDULE_RUN_MODEL);
    database.define('agent_schedule_attempts', SCHEDULE_ATTEMPT_MODEL);
    database.define('agent_usage_turns', AGENT_USAGE_TURN_MODEL);
    database.define('agent_usage_calls', AGENT_USAGE_CALL_MODEL);
    database.define(AGENT_TURN_CHECKPOINT_TABLE, AGENT_TURN_CHECKPOINT_MODEL);
    defineEngagementEventModel(database);
    defineEngagementEventMigrationModel(database);
    usage = new DatabaseAgentUsageStore(database, Number(config.usage?.retentionDays ?? 30));
    resources.provide(agentUsageStoreToken, usage);
  } else {
    getLogger('agent').warn(formatCompact({ op: 'structured_storage', status: 'unsupported', detail: '结构化用量与任务存储需要 SQLite、MySQL 或 PostgreSQL' }));
  }
  if (!sessionsInDatabase) foundation.agent.markMemoryPersistenceReady();
  // Register cleanup during setup — root lifecycle is sealed before activateNext runs.
  let stopped = false;
  let pendingPrune: Promise<void> | undefined;
  let pendingStart: Promise<void> | undefined;
  let pendingIdMigration: Promise<void> | undefined;
  const idMigrationAbort = new AbortController();
  const historyAbort = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  let off = () => {};
  const pruneTraceArchive = async () => {
    try { await pruneTraces?.(); }
    catch { getLogger('agent').warn(formatCompact({ op: 'trace_prune', status: 'failed', detail: '轨迹保留期清理失败' })); }
  };
  // `database.historyRetentionDays`: messages by their own time, so a session in use keeps its recent ones.
  const pruneHistory = async () => {
    if (historyRetentionDays === undefined || !sql || !sessionsInDatabase) return;
    const before = Date.now() - historyRetentionDays * 86_400_000;
    try {
      const messages = database.models.get('agent_messages'), summaries = database.models.get('agent_summaries');
      if (!messages || !summaries) return;
      const forget = (rows: readonly Record<string, unknown>[]) => {
        for (const id of new Set(rows.map(row => String(row.session_id)))) foundation.agent.contextRepository?.forgetSession?.(id);
      };
      // A summary this old only covers messages older still. Rows without a time (0) are kept.
      const expired = { created_at: { $gt: 0, $lt: before } };
      const summarized = await summaries.select('session_id').where(expired);
      if (summarized.length > 0) await summaries.delete().where(expired);
      forget(summarized);
      const rows = await pruneRowsByAge(messages, { timeField: 'timestamp', before, fields: ['session_id'], signal: historyAbort.signal, onDeleted: forget });
      if (rows > 0) getLogger('agent').info(formatCompact({ op: 'history_prune', table: 'agent_messages', rows, days: historyRetentionDays }));
    } catch { getLogger('agent').warn(formatCompact({ op: 'history_prune', status: 'failed', detail: 'Agent 消息保留期清理失败' })); }
  };
  const pruneEngagementJournal = async () => {
    try { await foundation.engagementJournal?.prune(Date.now()); }
    catch { getLogger('agent').warn(formatCompact({ op: 'engagement_journal_prune', status: 'failed', detail: '协作事件日志清理失败' })); }
  };
  lifecycle.add(async () => {
    stopped = true;
    off();
    stopSceneFactPruning();
    if (timer) clearInterval(timer);
    idMigrationAbort.abort();
    historyAbort.abort();
    await pendingIdMigration;
    await pendingStart;
    await pendingPrune;
  });
  handoff.add({ activateNext: async signal => {
    signal.throwIfAborted();
    const raw = database?.getRawDatabase() as StructuredDatabase | undefined;
    if (sessionsInDatabase) {
      if (!raw) throw new Error('Agent persistence requires an active database connection');
      if (sql) {
        await migrateAgentQueryColumns(raw);
        await ensureAgentTurnIndexes(raw);
      }
      await activateAiDatabaseStorage(raw, { aiService: foundation.service, zhinAgent: foundation.agent }, config, foundation.semanticMemory);
      foundation.agent.markMemoryPersistenceReady();
    }
    if (sql) {
      // Every AI turn appends to and reads back one engagement; the table keeps 30 days of them.
      if (raw) {
        await ensureDatabaseIndex(raw, ENGAGEMENT_EVENTS_TABLE, 'engagement_events_engagement_seq',
          [{ name: 'engagement_id', text: true }, { name: 'seq' }]);
      }
      foundation.setEngagementJournal?.(
        new DatabaseEngagementJournal(createHostEngagementJournalDatabase(database)),
      );
      // #1250 b35: split engagements that pre-b35 counter ids merged across restarts (once, in the
      // background). The journal only writes run-scoped ids, so it never touches the rows moved.
      pendingIdMigration ??= migrateProjectEngagementIds(database, idMigrationAbort.signal);
      await foundation.schedule.store.activateDatabase(new DatabaseScheduleJobStorage(database));
      foundation.schedule.history.activateRepository(new DatabaseScheduleHistoryRepository(database));
      foundation.agent.turnCheckpoints?.activateDatabase(new DatabaseTurnCheckpointStorage(database));
      await foundation.agent.turnCheckpoints?.prune();
    }
    if (sql && raw) {
      await ensureScheduleHistoryIndexes(raw);
    }
    if (sql && raw && decisions()) {
      await ensureDatabaseIndex(raw, AI_DECISION_EVENTS_TABLE, 'ai_decision_events_ts', [{ name: 'ts' }]);
      await ensureDatabaseIndex(raw, AI_DECISION_EVENTS_TABLE, 'ai_decision_events_turn', [{ name: 'turn_id', text: true }, { name: 'ts' }]);
    }
    await decisions()?.prune(auditRetentionDays);
    await pruneGroupRules();
    await pruneSceneFacts();
    if (sql && raw && sessionsInDatabase) {
      await ensureDatabaseIndex(raw, AI_SCENE_MEMBERS_TABLE, 'ai_scene_members_key',
        [{ name: 'platform', text: true }, { name: 'scene_key', text: true }, { name: 'user_id', text: true }]);
      await ensureDatabaseIndex(raw, AI_SCENE_MEMBERS_TABLE, 'ai_scene_members_updated', [{ name: 'updated_at' }]);
    }
    if (usage && raw) {
      await usage.prune();
      await ensureDatabaseIndex(raw, 'agent_usage_turns', 'agent_usage_turns_ended', [{ name: 'ended_at' }]);
      await ensureDatabaseIndex(raw, 'agent_usage_calls', 'agent_usage_calls_root', [{ name: 'root_id' }]);
      await ensureDatabaseIndex(raw, 'agent_usage_calls', 'agent_usage_calls_ended', [{ name: 'root_ended_at' }]);
    }
    signal.throwIfAborted();
    off = admission.onActivate(() => {
      if (stopped) return;
      const scenes = sceneFacts();
      if (scenes) stopSceneFactPruning = scenes.startPruning();
      // Timers only become live after the fully migrated generation is published.
      pendingStart = foundation.schedule.start().catch(() => {
        getLogger('agent').warn(formatCompact({ op: 'schedule_start', status: 'failed', detail: '定时任务启动失败' }));
      });
      // The history owner coalesces cleanup and owns its errors; driver IO cannot gate publication or shutdown.
      foundation.schedule.history.housekeeping();
      // Diagnostic storage must not delay generation publication or Agent admission.
      pendingPrune = Promise.all([
        pruneTraceArchive(),
        pruneEngagementJournal(),
        pruneHistory(),
      ]).then(() => undefined).finally(() => { pendingPrune = undefined; });
      if (usage || decisions() || pruneTraces || historyRetentionDays !== undefined || foundation.engagementJournal || foundation.agent.getGroupRules?.()?.persistent || foundation.schedule.history || foundation.agent.usageQuota) {
        timer = setInterval(() => {
          if (stopped) return;
          foundation.schedule.history.housekeeping();
          // In-memory quota buckets (one per user/group) are only reclaimed here.
          foundation.agent.usageQuota?.prune();
          if (pendingPrune) return;
          pendingPrune = Promise.all([
            usage?.prune().catch(() => {
              getLogger('agent').warn(formatCompact({ op: 'usage_prune', status: 'failed', detail: '用量保留期清理失败' }));
            }),
            // Never rejects for database errors (only logs); see DecisionEventLog.prune.
            decisions()?.prune(auditRetentionDays),
            pruneTraceArchive(),
            pruneEngagementJournal(),
            pruneHistory(),
            pruneGroupRules(),
            foundation.agent.turnCheckpoints?.prune(),
          ]).then(() => undefined).finally(() => { pendingPrune = undefined; });
        }, 3_600_000);
        timer.unref();
      }
    });
  } });
}

async function migrateAgentQueryColumns(database: StructuredDatabase): Promise<void> {
  await ensureDatabaseColumns(database, 'agent_sessions', AGENT_SESSION_SOURCE_MODEL);
  await ensureDatabaseColumns(database, 'agent_messages', AGENT_MESSAGE_QUERY_MODEL);
  const messages = database.models.get('agent_messages')!;
  for (const priorVersion of [null, 1] as const) {
    while (true) {
      const rows = await messages
        .select('id', 'payload', 'timestamp', 'conversation_event_id', 'conversation_key', 'platform_message_id')
        .where({ query_version: priorVersion })
        .orderBy('id')
        .limit(200);
      if (!rows.length) break;
      for (const row of rows) {
        const message = parseAgentMessageRow(row as never);
        if (!message) throw new Error(`Cannot migrate malformed agent message ${String(row.id)}`);
        await messages.update(agentMessageQueryFields(message)).where({ id: row.id, query_version: priorVersion });
      }
    }
  }
  await ensureDatabaseIndex(database, 'agent_sessions', 'agent_sessions_key_status_time', [{ name: 'session_key', text: true }, { name: 'status', text: true }, { name: 'updated_at' }]);
  // Prefix sizes stay below MySQL's composite-key byte limit. Remaining owner
  // dimensions are still enforced by the SQL predicate before LIMIT/OFFSET.
  await ensureDatabaseIndex(database, 'agent_sessions', 'agent_sessions_personal_current', [
    { name: 'source_root', text: true }, { name: 'source_instance', text: true }, { name: 'source_subject', text: true },
    { name: 'status', text: true }, { name: 'updated_at' }, { name: 'session_id', text: true },
  ]);
  await ensureDatabaseIndex(database, 'agent_messages', 'agent_messages_session_time', [{ name: 'session_id', text: true }, { name: 'timestamp' }]);
  await ensureDatabaseIndex(database, 'agent_messages', 'agent_messages_actor_time', [{ name: 'actor_id', text: true }, { name: 'timestamp' }]);
  await ensureDatabaseIndex(database, 'agent_messages', 'agent_messages_conversation_event', [{ name: 'conversation_event_id' }]);
  await ensureDatabaseIndex(database, 'agent_messages', 'agent_messages_message_key', [{ name: 'message_key', text: true }]);
}

/** Lookups every AI turn makes; without these each one scans the whole table. */
async function ensureAgentTurnIndexes(database: StructuredDatabase): Promise<void> {
  await ensureDatabaseIndex(database, 'agent_sessions', 'agent_sessions_session', [{ name: 'session_id', text: true }]);
  // `agent_messages_session_time` cannot serve "latest row id of a session" without sorting it.
  await ensureDatabaseIndex(database, 'agent_messages', 'agent_messages_session_id', [{ name: 'session_id', text: true }, { name: 'id' }]);
  // Not on created_at: reading it backwards would flip summaries saved in the same millisecond (the table has no id).
  await ensureDatabaseIndex(database, 'agent_summaries', 'agent_summaries_session', [{ name: 'session_id', text: true }]);
  await ensureDatabaseIndex(database, 'ai_user_profiles', 'ai_user_profiles_user', [{ name: 'user_id', text: true }]);
  await ensureDatabaseIndex(database, 'ai_user_relations', 'ai_user_relations_user', [{ name: 'user_id', text: true }, { name: 'platform', text: true }]);
  await ensureDatabaseIndex(database, 'ai_session_profiles', 'ai_session_profiles_scene', [{ name: 'scene_key', text: true }, { name: 'platform', text: true }]);
}

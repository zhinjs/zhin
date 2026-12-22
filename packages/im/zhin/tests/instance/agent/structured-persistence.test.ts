import { createHash } from 'node:crypto';
import { ensureDatabaseIndex, type StructuredDatabase } from '@zhin.js/database';
// Composition-root integration: real SQLite and public Agent storage ports, no model/platform calls.
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Scope, rootPluginId, childPluginId, databaseRootHostToken, GenerationHandoffStack, DisposeStack } from '@zhin.js/kernel';
import { SCHEDULE_JOB_MODEL, SCHEDULE_JOB_MIGRATION_MODEL, DatabaseScheduleJobStorage, AgentUsageCollector, agentUsageStoreToken,
  ScheduleExecutionHistory, FileScheduleHistoryRepository } from '@zhin.js/agent/runtime';
import { ScheduleJobStore, type TurnRequest } from '@zhin.js/agent';
import { createScopedTraceJournal } from '@zhin.js/agent/trace';
import { AgentSessionStore, DatabaseContextRepository, AGENT_MESSAGE_MODEL, AGENT_SESSION_MODEL, AGENT_SUMMARY_MODEL, parseAgentMessageRow } from '@zhin.js/ai';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { installAgentPersistence } from '@zhin.js/agent/runtime';
import { defineEngagementEventModel, ENGAGEMENT_EVENT_MIGRATIONS_TABLE } from '@zhin.js/harness';

const request = {
  identity: { turnId: 'turn-1', traceId: 'trace-1' }, session: { key: 'channel:key' },
  origin: { kind: 'im', platform: 'slack', endpoint: 'bot', scope: 'channel', sceneId: 'room', conversation: {
    endpoint: { adapter: 'root/slack', id: 'root/slack\0bot' }, kind: 'channel', id: 'room', parent: { kind: 'channel', id: 'guild' }, threadId: 'thread',
  } }, principal: { subjectId: 'alice', roles: [] }, input: { text: 'CHAT_BODY_MUST_NOT_ENTER_USAGE' },
} as unknown as TurnRequest;

const dialects = ['sqlite', ...(process.env.ZHIN_TEST_STRUCTURED_SQL === '1' ? ['mysql', 'pg'] : [])];
describe('history maintenance lifecycle', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
  }
  async function settle() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
  function fixture(history: ScheduleExecutionHistory, pruneTrace?: () => Promise<unknown>) {
    const lifecycle = new DisposeStack(), handoff = new GenerationHandoffStack();
    let publish!: () => void;
    const off = vi.fn(), start = vi.fn(async () => {});
    installAgentPersistence({ resources: new Scope(rootPluginId()), handoff, lifecycle,
      admission: { onActivate: (listener: () => void) => { publish = listener; return off; } } as never }, {
      agent: { markMemoryPersistenceReady: vi.fn() }, semanticMemory: null, schedule: { start, history },
    } as never, { sessions: { useDatabase: false } } as never, pruneTrace);
    lifecycle.seal(); handoff.seal();
    return { lifecycle, handoff, off, start, publish: () => publish() };
  }
  function repository(prune: () => Promise<number>) {
    return { save: vi.fn(async () => {}), read: vi.fn(async () => undefined), page: vi.fn(async () => []), prune };
  }
  it('publishes and starts scheduling without awaiting a hung automatic history prune', async () => {
    vi.useFakeTimers();
    const held = deferred<number>();
    const prune = vi.fn(() => held.promise);
    const history = new ScheduleExecutionHistory({ repository: repository(prune), secrets: [] });
    const runtime = fixture(history);
    const activating = runtime.handoff.activateNext(new AbortController().signal);
    let activated = false; void activating.then(() => { activated = true; });
    try {
      await settle();
      expect(activated).toBe(true);
      expect(prune).not.toHaveBeenCalled();
      runtime.publish(); await settle();
      expect(runtime.start).toHaveBeenCalledOnce();
      expect(prune).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(3 * 3_600_000);
      expect(prune).toHaveBeenCalledOnce();
    } finally { held.resolve(0); await activating; await runtime.lifecycle.dispose(); history.close(); vi.useRealTimers(); }
  });
  it('disposes while hourly history cleanup is hung, without accepting another cleanup or changing other tasks', async () => {
    vi.useFakeTimers();
    const held = deferred<number>();
    const prune = vi.fn<() => Promise<number>>().mockResolvedValueOnce(0).mockImplementation(() => held.promise);
    const history = new ScheduleExecutionHistory({ repository: repository(prune), secrets: [] });
    const runtime = fixture(history);
    let disposing: Promise<void> | undefined;
    try {
      await runtime.handoff.activateNext(new AbortController().signal);
      runtime.publish(); await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(prune).toHaveBeenCalledTimes(2);
      let disposed = false;
      disposing = runtime.lifecycle.dispose().then(() => { disposed = true; });
      await settle();
      expect(disposed).toBe(true);
      expect(runtime.off).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(2 * 3_600_000);
      expect(prune).toHaveBeenCalledTimes(2);
    } finally { held.resolve(0); await disposing; await runtime.lifecycle.dispose(); history.close(); vi.useRealTimers(); }
  });
  it('retains the existing teardown wait for unrelated trace maintenance', async () => {
    vi.useFakeTimers();
    const held = deferred<void>();
    const history = new ScheduleExecutionHistory({ repository: repository(vi.fn(async () => 0)), secrets: [] });
    const runtime = fixture(history, () => held.promise);
    let disposing: Promise<void> | undefined;
    try {
      await runtime.handoff.activateNext(new AbortController().signal);
      runtime.publish(); await settle();
      let disposed = false;
      disposing = runtime.lifecycle.dispose().then(() => { disposed = true; });
      await settle(); expect(disposed).toBe(false);
      held.resolve(); await disposing; expect(disposed).toBe(true);
    } finally { held.resolve(); await disposing; await runtime.lifecycle.dispose(); history.close(); vi.useRealTimers(); }
  });
});
describe('trace archive maintenance lifecycle', () => {
  it('prunes at activation and while idle, isolates errors, and stops with the generation', async () => {
    vi.useFakeTimers();
    const lifecycle = new DisposeStack(), handoff = new GenerationHandoffStack();
    let publish!: () => void;
    const off = vi.fn();
    const admission = { onActivate: (listener: () => void) => { publish = listener; return off; } };
    const foundation = { agent: { markMemoryPersistenceReady: vi.fn() }, semanticMemory: null,
      schedule: { start: vi.fn(async () => {}), history: { housekeeping: vi.fn() } } };
    const prune = vi.fn(async () => {});
    try {
      installAgentPersistence({ resources: new Scope(rootPluginId()), handoff, lifecycle, admission: admission as never },
        foundation as never, { sessions: { useDatabase: false } } as never, prune);
      lifecycle.seal(); handoff.seal();
      await handoff.activateNext(new AbortController().signal);
      expect(prune).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(prune).not.toHaveBeenCalled();
      publish();
      await vi.advanceTimersByTimeAsync(0);
      expect(prune).toHaveBeenCalledTimes(1);
      prune.mockRejectedValueOnce(new Error('synthetic prune failure'));
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(prune).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(prune).toHaveBeenCalledTimes(3);
      await lifecycle.dispose();
      expect(off).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(prune).toHaveBeenCalledTimes(3);
    } finally { await lifecycle.dispose(); vi.useRealTimers(); }
  });
});

describe.each(dialects)('Agent structured persistence without Workroom (%s)', dialect => {
  let dir: string;
  let host: ReturnType<typeof createDatabaseHost>;
  let cleanup: DisposeStack;
  function createHost() {
    return createDatabaseHost(dialect === 'sqlite' ? { dialect, filename: join(dir, 'db.sqlite') } : {
      dialect, host: '127.0.0.1', port: Number(process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PORT' : 'ZHIN_TEST_MYSQL_PORT']),
      user: 'zhin', password: process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PASSWORD' : 'ZHIN_TEST_MYSQL_PASSWORD'] ?? 'zhin', database: 'zhin_test', pool: { max: 3 },
    });
  }
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'zhin-agent-db-')); host = createHost(); cleanup = new DisposeStack(); });
  afterEach(async () => {
    await cleanup.dispose();
    if (dialect !== 'sqlite' && host.started) {
      const raw = host.getRawDatabase() as StructuredDatabase;
      for (const table of host.tables()) await raw.query(`DROP TABLE IF EXISTS ${dialect === 'mysql' ? '`' + table + '`' : '"' + table + '"'}`);
    }
    await host.stop(); await rm(dir, { recursive: true, force: true });
  });

  async function activate(retentionDays = 30, probeJournal = true, database: typeof host = host) {
    const resources = new Scope(rootPluginId()), handoff = new GenerationHandoffStack();
    resources.provide(databaseRootHostToken, database); handoff.add({ activateNext: () => host.start() });
    const foundation: Record<string, unknown> = {
      agent: { configure: vi.fn(), upgradeProfilesToDatabase: vi.fn(), markMemoryPersistenceReady: vi.fn() },
      service: {},
      semanticMemory: null,
      engagementJournal: undefined,
      setEngagementJournal(journal: unknown) {
        foundation.engagementJournal = journal;
      },
      schedule: {
        store: new ScheduleJobStore({ dataDir: join(dir, 'data') }),
        start: vi.fn(async () => {}),
        history: new ScheduleExecutionHistory({ repository: new FileScheduleHistoryRepository(join(dir, 'data', 'schedule-executions')) }),
      },
    };
    let publish!: () => void;
    const admission = { onActivate: (listener: () => void) => { publish = listener; return () => {}; } };
    installAgentPersistence({ resources, handoff, lifecycle: cleanup, admission: admission as never }, foundation as never, { usage: { retentionDays } } as never);
    expect(foundation.agent.markMemoryPersistenceReady).not.toHaveBeenCalled();
    // Production seals the root DisposeStack before activateNext; cleanup must register in setup.
    cleanup.seal();
    handoff.seal(); await handoff.activateNext(new AbortController().signal);
    const engagementJournal = foundation.engagementJournal as {
      append(event: Record<string, unknown>): Promise<unknown>;
      read(id: string): Promise<readonly unknown[]>;
      prune(now: number): Promise<number>;
    };
    const eventAt = Date.now();
    if (probeJournal) await probe();
    async function probe() {
    await engagementJournal.append({
      engagementId: 'eng-test-1',
      at: eventAt,
      type: 'engagement_opened',
      data: { initiator: 'actor:test', goal: 'verify host database adapter' },
    });
    await expect(engagementJournal.read('eng-test-1')).resolves.toHaveLength(1);
    await expect(engagementJournal.prune(eventAt + 100 * 86_400_000)).resolves.toBe(1);
    }
    expect(foundation.schedule.start).not.toHaveBeenCalled(); publish();
    expect((foundation.agent as { markMemoryPersistenceReady: unknown }).markMemoryPersistenceReady).toHaveBeenCalledOnce();
    expect((foundation.agent as { configure: unknown }).configure).toHaveBeenCalled(); expect((foundation.schedule as { start: unknown }).start).toHaveBeenCalledOnce();
    expect(new Scope(childPluginId(rootPluginId(), 'plugin'), resources).has(agentUsageStoreToken)).toBe(false);
    return { store: resources.use(agentUsageStoreToken), foundation };
  }

  async function seedReusedIds() {
    const seed = createHost();
    defineEngagementEventModel(seed);
    await seed.start();
    const events = seed.models.get('engagement_events')!;
    const rows: Array<[number, string, Record<string, unknown>]> = [
      [1_000, 'engagement_opened', { rootMailId: 'm2', rootGrantId: 'g1' }],
      [1_010, 'mail_admitted', { mailId: 'm2', grantId: 'g1' }],
      [5_000, 'engagement_opened', { rootMailId: 'm2', rootGrantId: 'g1' }],
      [5_010, 'mail_admitted', { mailId: 'm2', grantId: 'g1' }],
      [5_020, 'engagement_closed', { status: 'completed' }],
    ];
    for (const [seq, [at, type, data]] of rows.entries()) {
      // Recent rows: the activation prune keeps them.
      await events.insert({ id: `m7:${seq}`, engagement_id: 'm7', seq, at: Date.now() - 60_000 + at, type, data: JSON.stringify(data) });
    }
    await seed.stop();
  }

  it('indexes the lookups every AI turn makes', async () => {
    await activate();
    const raw = host.getRawDatabase() as StructuredDatabase;
    const expected: Record<string, string> = {
      engagement_events: 'engagement_events_engagement_seq', agent_sessions: 'agent_sessions_session',
      agent_messages: 'agent_messages_session_id', agent_summaries: 'agent_summaries_session',
      ai_user_profiles: 'ai_user_profiles_user', ai_user_relations: 'ai_user_relations_user', ai_session_profiles: 'ai_session_profiles_scene',
    };
    for (const [table, index] of Object.entries(expected)) {
      const rows = await raw.query<Record<string, unknown>[]>(dialect === 'sqlite' ? `PRAGMA index_list("${table}")`
        : dialect === 'mysql' ? `SHOW INDEX FROM \`${table}\`` : `SELECT indexname AS name FROM pg_indexes WHERE tablename = '${table}'`);
      expect(rows.map(row => row.name ?? row.Key_name), table).toContain(index);
    }
    if (dialect !== 'sqlite') return;
    for (const sql of [
      'SELECT "seq" FROM "engagement_events" WHERE "engagement_id" = ?',
      'SELECT * FROM "agent_sessions" WHERE "session_id" = ?',
      'SELECT "id" FROM "agent_messages" WHERE "session_id" = ? ORDER BY "id" DESC LIMIT 1',
      'SELECT * FROM "agent_summaries" WHERE "session_id" = ?',
      'SELECT * FROM "ai_user_profiles" WHERE "user_id" = ?',
      'SELECT * FROM "ai_user_relations" WHERE "platform" = ? AND "user_id" = ?',
      'SELECT * FROM "ai_session_profiles" WHERE "platform" = ? AND "scene_key" = ?',
    ]) {
      const plan = await raw.query<Record<string, unknown>[]>(`EXPLAIN QUERY PLAN ${sql}`, Array(sql.split('?').length - 1).fill('x'));
      expect(plan.map(row => String(row.detail)).join('; '), sql).toMatch(/^SEARCH (?!.*TEMP B-TREE)/);
    }
  });

  it('keeps the later of two summaries saved in the same millisecond', async () => {
    if (dialect !== 'sqlite') return; // Other databases leave the order of equal timestamps open.
    await activate();
    const summaries = host.models.get('agent_summaries')!;
    for (const summary of ['first', 'second']) {
      await summaries.insert({ session_id: 's', summary, anchor_message_id: null, branch_anchor_message_id: null, created_at: 1 });
    }
    const raw = host.getRawDatabase() as StructuredDatabase;
    const repository = new DatabaseContextRepository(raw.models.get('agent_messages') as never, raw.models.get('agent_summaries') as never,
      new AgentSessionStore(raw.models.get('agent_sessions') as never));
    expect(JSON.stringify((await repository.loadContext('s')).messages)).toContain('second');
  });

  it('accepts an index another instance creates at the same time', async () => {
    if (dialect === 'sqlite') return;
    await host.start();
    const raw = host.getRawDatabase() as StructuredDatabase;
    await raw.query('CREATE TABLE index_race (a INTEGER)');
    try {
      await Promise.all(Array.from({ length: 3 }, () => ensureDatabaseIndex(raw, 'index_race', 'index_race_a', [{ name: 'a' }])));
    } finally { await raw.query('DROP TABLE index_race'); }
  });

  type Journal = { listEngagements(): Promise<readonly string[]>; read(id: string): Promise<readonly { type: string; data: Record<string, unknown> }[]> };

  it('splits engagements merged under reused pre-b35 ids once after activation (#1250 b35)', async () => {
    await seedReusedIds();
    const { foundation } = await activate(30, false);
    const journal = foundation.engagementJournal as Journal;
    await vi.waitFor(async () => expect(await journal.listEngagements()).not.toContain('m7'), { timeout: 5_000 });
    const ids = await journal.listEngagements();
    expect(ids).toHaveLength(2);
    const parts = await Promise.all(ids.map(id => journal.read(id)));
    expect(parts.map(part => part.length).sort()).toEqual([2, 3]);
    for (const part of parts) expect(part[0]!.type).toBe('engagement_opened');
    expect(new Set(parts.map(part => part[0]!.data.rootMailId)).size).toBe(2);
    await vi.waitFor(async () => expect(await host.models.get(ENGAGEMENT_EVENT_MIGRATIONS_TABLE)!.select('id', 'version'))
      .toEqual([expect.objectContaining({ id: 1, version: 1 })]), { timeout: 5_000 });
  });

  it('does not hold activation for the id migration (#1250 b35 review: ready timeout)', async () => {
    await seedReusedIds();
    // A slow database for the migration only: its transactions wait until released (other
    // activation steps use transactions too and must not be held).
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = new Proxy(host, {
      get(target, property) {
        if (property === 'transaction') {
          return async (callback: Parameters<typeof host.transaction>[0]) => {
            if (new Error().stack?.includes('migrateEngagementEventIds')) await gate;
            return target.transaction(callback);
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const { foundation } = await activate(30, false, slow);
    const journal = foundation.engagementJournal as Journal;
    // Activated while the migration waits: the journal serves the legacy id as it is.
    expect(await journal.listEngagements()).toEqual(['m7']);
    release();
    await vi.waitFor(async () => expect(await journal.listEngagements()).toHaveLength(2), { timeout: 5_000 });
    expect(await journal.listEngagements()).not.toContain('m7');
  });

  it('registers schedule/usage cleanup before DisposeStack seal so activateNext does not throw', async () => {
    const resources = new Scope(rootPluginId()), handoff = new GenerationHandoffStack();
    resources.provide(databaseRootHostToken, host); handoff.add({ activateNext: () => host.start() });
    const foundation = { agent: { configure: vi.fn(), upgradeProfilesToDatabase: vi.fn(), markMemoryPersistenceReady: vi.fn() },
      service: {}, semanticMemory: null, schedule: { store: new ScheduleJobStore({ dataDir: join(dir, 'data-seal') }), start: vi.fn(async () => {}),
        history: new ScheduleExecutionHistory({ repository: new FileScheduleHistoryRepository(join(dir, 'data-seal', 'schedule-executions')) }) } };
    let publish!: () => void;
    const admission = { onActivate: (listener: () => void) => { publish = listener; return () => {}; } };
    installAgentPersistence({ resources, handoff, lifecycle: cleanup, admission: admission as never }, foundation as never, { usage: { retentionDays: 30 } } as never);
    cleanup.seal();
    handoff.seal();
    await expect(handoff.activateNext(new AbortController().signal)).resolves.toBeUndefined();
    publish();
    expect(foundation.schedule.start).toHaveBeenCalledOnce();
    await expect(cleanup.dispose()).resolves.toBeUndefined();
  });

  it('deletes Agent messages past database.historyRetentionDays and keeps a session in use working', async () => {
    const DAY = 86_400_000;
    const resources = new Scope(rootPluginId()), handoff = new GenerationHandoffStack();
    resources.provide(databaseRootHostToken, host); handoff.add({ activateNext: () => host.start() });
    const agent: Record<string, unknown> = { configure: vi.fn(), upgradeProfilesToDatabase: vi.fn(), markMemoryPersistenceReady: vi.fn() };
    const foundation = { agent, service: {}, semanticMemory: null, schedule: { store: new ScheduleJobStore({ dataDir: join(dir, 'data-history') }), start: vi.fn(async () => {}),
      history: new ScheduleExecutionHistory({ repository: new FileScheduleHistoryRepository(join(dir, 'data-history', 'schedule-executions')) }) } };
    let publish!: () => void;
    installAgentPersistence({ resources, handoff, lifecycle: cleanup, admission: { onActivate: (listener: () => void) => { publish = listener; return () => {}; } } as never },
      foundation as never, {} as never, undefined, 30);
    cleanup.seal(); handoff.seal();
    await handoff.activateNext(new AbortController().signal);
    const raw = host.getRawDatabase() as StructuredDatabase;
    const sessions = new AgentSessionStore(raw.models.get('agent_sessions') as never);
    const repository = new DatabaseContextRepository(raw.models.get('agent_messages') as never, raw.models.get('agent_summaries') as never, sessions);
    agent.contextRepository = repository;
    const say = (text: string, daysAgo: number) => ({ role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() - daysAgo * DAY });
    const texts = async (id: string) => (await repository.loadContext(id)).messages.map(message => (message.content as { text: string }[])[0]!.text);
    const { session_id: used } = await sessions.getOrCreateActive({ session_key: 'used' });
    const { session_id: idle } = await sessions.getOrCreateActive({ session_key: 'idle' });
    await repository.appendMessages(used, [say('expired', 40), say('covered', 35)]);
    await repository.saveSummary(used, 'old summary');
    await host.models.get('agent_summaries')!.update({ created_at: Date.now() - 34 * DAY }).where({ session_id: used });
    await repository.appendMessages(idle, [say('idle', 50)]);
    await repository.appendMessages(used, [say('kept', 2), say('latest', 1)]);
    expect(await texts(used)).toHaveLength(5);

    publish();
    await vi.waitFor(async () => expect(await host.models.get('agent_messages')!.select('id')).toHaveLength(2), { timeout: 5_000 });
    expect(await host.models.get('agent_summaries')!.select('session_id')).toEqual([]);
    expect(await texts(used)).toEqual(['kept', 'latest']);
    expect(await texts(idle)).toEqual([]);
    // Both sessions go on: new messages append and a compaction still saves.
    await repository.appendMessages(idle, [say('back again', 0)]);
    expect(await texts(idle)).toEqual(['back again']);
    await repository.appendMessages(used, [say('next', 0)]);
    const loaded = (await repository.loadContext(used)).messages;
    expect(await repository.saveCompactionSummary(used, 'new summary', loaded.slice(0, 2))).toBe(true);
    expect(await texts(used)).toEqual([expect.stringContaining('new summary'), 'next']);
  });

  it('stores root/child numeric usage with explicit zero and unknown, preserves exact address and prunes independently', async () => {
    const { store } = await activate();
    const collector = new AgentUsageCollector('root', request, { provider: 'p', model: 'm' });
    const journal = createScopedTraceJournal({ append: event => collector.record(event) }, { turnId: 'child', sessionKey: 'child-session' });
    await journal.append({ type: 'usage', model: 'm2', provider: 'p2', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0,
      cacheReadTokens: 0, reported: { input: false, output: true, totalTokens: false, cacheRead: true } } });
    collector.record({ type: 'usage', model: 'm', provider: 'p', usage: { promptTokens: 20, completionTokens: 2, totalTokens: 22 } });
    collector.record({ type: 'chunk', content: 'OUTPUT_MUST_NOT_ENTER_USAGE' });
    const record = collector.finish('completed'); await store.save(record); await store.save(record);
    const turns = await host.models.get('agent_usage_turns')!.select();
    const calls = await host.models.get('agent_usage_calls')!.select().orderBy('turn_id');
    expect(turns).toHaveLength(1); expect(calls).toHaveLength(2);
    expect(turns[0]).toMatchObject({ call_count: 2, endpoint_id: 'k1:root/slack%00bot', parent_id: 'k1:guild', thread_id: 'k1:thread', principal_id: 'k1:alice' });
    expect(calls.find(row => row.turn_id === 'k1:child')).toMatchObject({ input_tokens: null, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: null });
    expect(JSON.stringify([turns, calls])).not.toContain('MUST_NOT_ENTER_USAGE');
    const stale = Date.now() - 31 * 86_400_000;
    await host.models.get('agent_usage_calls')!.update({ ended_at: stale }).where({ root_id: record.turn.id });
    await store.prune(); // A long-running root retains all its calls as one unit.
    expect(await host.models.get('agent_usage_calls')!.select()).toHaveLength(2);
    await host.models.get('agent_usage_turns')!.update({ ended_at: stale }).where({ id: record.turn.id });
    await host.models.get('agent_usage_calls')!.update({ root_ended_at: stale }).where({ root_id: record.turn.id });
    await store.prune();
    expect(await host.models.get('agent_usage_turns')!.select()).toEqual([]);
    expect(await host.models.get('agent_usage_calls')!.select()).toEqual([]);
    expect(host.tables()).toContain('agent_messages');
  });

  it('adds query fields to an old DB without changing message, tree or compaction rows', async () => {
    const strip = (model: Record<string, unknown>, names: readonly string[]) => Object.fromEntries(Object.entries(model).filter(([name]) => names.includes(name)));
    host.define('agent_messages', strip(AGENT_MESSAGE_MODEL, ['id', 'session_id', 'role', 'payload', 'parent_id', 'extra', 'timestamp']));
    host.define('agent_sessions', strip(AGENT_SESSION_MODEL, ['session_id', 'session_key', 'model', 'status', 'active_leaf_message_id', 'created_at', 'updated_at']));
    host.define('agent_summaries', AGENT_SUMMARY_MODEL); await host.start();
    const message = { role: 'user', content: [{ type: 'text', text: 'hello' }], timestamp: 10, actor: { subjectId: 'alice', scope: 'channel' }, cause: { turnId: 'old' } };
    const v1Message = {
      role: 'user',
      content: [{ type: 'text', text: 'linked' }],
      timestamp: 20,
      messageId: 'plat-99',
      conversationEventId: 42,
      conversationKey: 'slack:bot:channel:room',
      actor: { subjectId: 'bob', scope: 'channel' },
    };
    await host.models.get('agent_messages')!.insert({ id: 1, session_id: 'epoch', role: 'user', payload: JSON.stringify(message), parent_id: null, timestamp: 10 });
    await host.models.get('agent_messages')!.insert({ id: 2, session_id: 'epoch', role: 'user', payload: JSON.stringify(v1Message), parent_id: 1, timestamp: 20 });
    await host.models.get('agent_sessions')!.insert({ session_id: 'epoch', session_key: 'key', active_leaf_message_id: 2 });
    await host.models.get('agent_summaries')!.insert({ session_id: 'epoch', summary: 'prior', anchor_message_id: 1 });
    await host.stop(); host = createHost();
    await activate();
    const rows = await host.models.get('agent_messages')!.select().orderBy('id');
    const row = rows[0]!;
    expect(row).toMatchObject({ actor_id: 'k1:alice', actor_scope: 'channel', turn_id: 'k1:old', query_version: 2, parent_id: null, conversation_event_id: null, message_key: null });
    expect(parseAgentMessageRow(row as never)).toEqual(message);
    const row2 = rows[1]!;
    expect(row2).toMatchObject({
      actor_id: 'k1:bob',
      query_version: 2,
      conversation_event_id: 42,
      conversation_key: 'slack:bot:channel:room',
      platform_message_id: 'plat-99',
      message_key: 'slack:bot:channel:room:plat-99',
    });
    expect((await host.models.get('agent_sessions')!.select())[0]).toMatchObject({ active_leaf_message_id: 2, source_kind: null });
    expect((await host.models.get('agent_summaries')!.select())[0]).toMatchObject({ summary: 'prior', anchor_message_id: 1 });
  });

  it('adds locale to an old schedule table and retains Chinese and English across connections and restart', async () => {
    host.define('agent_schedule_jobs', Object.fromEntries(Object.entries(SCHEDULE_JOB_MODEL).filter(([name]) => name !== 'locale')));
    await host.start();
    await host.models.get('agent_schedule_jobs')!.insert({ id: createHash('sha256').update('legacy').digest('hex'), job_id: 'k1:legacy', position: 0, enabled: true,
      created_at: 1, updated_at: 1, schedule_kind: 'every', every_ms: 60_000, action_kind: 'agent', prompt: 'k1:work', notify_channel: 'silent' });
    await host.stop(); host = createHost();
    const { foundation } = await activate();
    expect(await foundation.schedule.store.getJob('legacy')).toMatchObject({ locale: 'zh-CN', action: { prompt: 'work' } });
    expect((await host.models.get('agent_schedule_jobs')!.select())[0]).toMatchObject({ locale: null });
    const english = { id: 'english', locale: 'en', enabled: true, createdAt: 2, updatedAt: 2,
      schedule: { kind: 'every', everyMs: 60_000 }, action: { kind: 'agent', prompt: '原始任务内容' },
      notify: { channel: 'im', target: { channel: 'im', scene: { platform: 'slack', endpointKey: 'bot', kind: 'channel', sceneId: 'room',
        parent: { kind: 'channel', sceneId: 'guild' } }, threadId: 'thread' } }, state: {} } as const;
    await foundation.schedule.store.upsertJob(english);
    const saved = await foundation.schedule.store.getJob('english');
    expect(saved).toEqual({ ...english, updatedAt: expect.any(Number) });
    const second = createHost();
    second.define('agent_schedule_jobs', SCHEDULE_JOB_MODEL);
    second.define('agent_schedule_migration', SCHEDULE_JOB_MIGRATION_MODEL);
    try {
      await second.start();
      const storage = new DatabaseScheduleJobStorage(second);
      expect(await storage.get('english')).toEqual(saved);
      expect(await storage.get('legacy')).toMatchObject({ locale: 'zh-CN', action: { prompt: 'work' } });
    } finally { await second.stop(); }
    await cleanup.dispose(); cleanup = new DisposeStack(); await host.stop(); host = createHost();
    const restarted = await activate();
    expect(await restarted.foundation.schedule.store.getJob('legacy')).toMatchObject({ locale: 'zh-CN' });
    expect(await restarted.foundation.schedule.store.getJob('english')).toEqual(saved);
  });

  it('imports schedule-jobs once and preserves concurrent per-job mutations across restart', async () => {
    await mkdir(join(dir, 'data'));
    const job = { id: 'job', enabled: true, createdAt: 1, updatedAt: 1, schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'agent', prompt: 'work' }, notify: { channel: 'silent' }, state: { lastStatus: 'error', retryCount: 2 },
      createdBy: { userId: 'alice', roles: ['user'] } };
    await writeFile(join(dir, 'data/schedule-jobs.json'), JSON.stringify({ version: 1, jobs: [job] }));
    const { foundation } = await activate(); const store = foundation.schedule.store;
    expect(await store.getJob('job')).toEqual({ ...job, locale: 'zh-CN' });
    await Promise.all([store.upsertJob({ ...job, id: 'second' } as never), store.updateJobState('job', { retryCount: 3 })]);
    expect((await store.listJobs()).map(job => job.id)).toEqual(['job', 'second']);
    expect((await store.getJob('job'))!.state.retryCount).toBe(3);
    await store.removeJob('job'); await cleanup.dispose(); cleanup = new DisposeStack(); await host.stop();
    host = createHost();
    const restarted = await activate();
    expect(await restarted.foundation.schedule.store.getJob('job')).toBeUndefined();
    expect((await restarted.foundation.schedule.store.listJobs()).map(job => job.id)).toEqual(['second']);
  });
  it('refuses a malformed legacy schedule file without completing migration or changing the file', async () => {
    await mkdir(join(dir, 'data'));
    const path = join(dir, 'data/schedule-jobs.json');
    const original = JSON.stringify({ version: 1, jobs: 'broken' });
    await writeFile(path, original);
    await expect(activate()).rejects.toThrow('Invalid schedule-jobs file');
    expect(await readFile(path, 'utf8')).toBe(original);
    expect(await host.models.get('agent_schedule_migration')!.select()).toEqual([]);
    expect(await host.models.get('agent_schedule_jobs')!.select()).toEqual([]);
  });

  it('keeps non-SQL configuration and file scheduling without structured usage tables', () => {
    const nonSql = createDatabaseHost({ dialect: 'memory' });
    const resources = new Scope(rootPluginId()), handoff = new GenerationHandoffStack();
    resources.provide(databaseRootHostToken, nonSql);
    const foundation = { agent: { markMemoryPersistenceReady: vi.fn() }, semanticMemory: null };
    installAgentPersistence({ resources, handoff, lifecycle: cleanup, admission: {} as never }, foundation as never, { sessions: { useDatabase: false } } as never);
    expect(nonSql.dialect).toBe('memory');
    expect(resources.has(agentUsageStoreToken)).toBe(false);
    expect(nonSql.tables()).not.toContain('agent_usage_turns');
    expect(nonSql.tables()).not.toContain('agent_schedule_jobs');
    expect(foundation.agent.markMemoryPersistenceReady).toHaveBeenCalledOnce();
  });

});

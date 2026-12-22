import { createReminderState } from '../../../../../plugins/utils/reminder/src/storage.js';
import { ADMIN_REMINDER_STATE_KEY } from '../../../../../plugins/utils/reminder/src/admin-tasks.js';
import { REMINDER_STATE_KEY } from '../../../../../plugins/utils/reminder/src/service.js';
import { createAdministratorRssState } from '../../../../../plugins/utils/rss/src/storage.js';
import { ADMIN_RSS_STATE_KEY } from '../../../../../plugins/utils/rss/src/admin-tasks.js';
import { CONVERSATION_EVENT_MODEL, CONVERSATION_EVENT_QUERY_MODEL, CONVERSATION_CURSOR_MODEL, DatabaseConversationEventStore, type ConversationEvent } from '@zhin.js/im-contract';
import {
  INBOX_MESSAGE_QUERY_COLUMNS,
  INBOX_MESSAGE_DEFINITION,
  INBOX_TABLE_MESSAGE,
  childPluginId,
  rootPluginId,
  PluginDatabaseHost,
  createRelationalStateStore,
  defineInboxTables,
  encodeTaskTarget,
  encodeStorageIdentity,
  type RelationalStateCodec,
  type DatabaseHostModel,
} from '@zhin.js/kernel';
import { migrateConversationColumns, migrateInboxColumns } from '@zhin.js/core/runtime';
import { dispatchExtendedConsoleRpc } from '@zhin.js/http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_USAGE_TURN_MODEL, AGENT_USAGE_CALL_MODEL, DatabaseAgentUsageStore, AgentUsageCollector, DatabaseScheduleJobStorage, SCHEDULE_JOB_MODEL, SCHEDULE_JOB_MIGRATION_MODEL } from '@zhin.js/agent/runtime';
import type { TurnRequest } from '@zhin.js/agent';
import { ensureDatabaseColumns, ensureDatabaseIndex, type StructuredDatabase } from '@zhin.js/database';
import { createDatabaseHost } from '@zhin.js/core/runtime';

type Book = { revision: number; items: readonly { id: string; state: string }[] };
const codec: RelationalStateCodec = {
  key: 'jobs/v1', header: { table: 'job_books', definition: { revision: { type: 'integer', nullable: true } } },
  tables: { jobs: { id: { type: 'text', primary: true }, state: { type: 'text' }, position: { type: 'integer' } } },
  encode(value) {
    const book = value as Book;
    return { header: { revision: book.revision }, rows: { jobs: book.items.map((item, position) => ({ ...item, position })) } };
  },
  decode(header, rows) { return { revision: Number(header.revision), items: rows.jobs!.map(row => ({ id: String(row.id), state: String(row.state) })) }; },
};

const dialects = ['sqlite', ...(process.env.ZHIN_TEST_STRUCTURED_SQL === '1' ? ['mysql', 'pg', 'mysql-single', 'pg-single'] : [])];
describe.each(dialects)('transactional relational state (%s)', mode => {
  const dialect = mode.split('-')[0]!;
  let directory: string;
  let host: ReturnType<typeof createDatabaseHost>;
  const owner = childPluginId(rootPluginId(), 'tasks');
  function createHost() {
    return createDatabaseHost(dialect === 'sqlite' ? { dialect, filename: join(directory, 'db.sqlite') } : {
      dialect, host: '127.0.0.1', port: Number(process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PORT' : 'ZHIN_TEST_MYSQL_PORT']),
      user: 'zhin', password: process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PASSWORD' : 'ZHIN_TEST_MYSQL_PASSWORD'] ?? 'zhin', database: 'zhin_test', ...(mode.endsWith('-single') ? {} : { pool: { max: 4 } }),
    });
  }
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'zhin-relational-')); host = createHost(); });
  afterEach(async () => {
    if (dialect !== 'sqlite' && host.started) {
      const raw = host.getRawDatabase() as StructuredDatabase;
      for (const table of host.tables()) await raw.query(`DROP TABLE IF EXISTS ${dialect === 'mysql' ? '`' + table + '`' : '"' + table + '"'}`);
    }
    await host.stop(); await rm(directory, { recursive: true, force: true });
  });

  it('migrates once, serializes concurrent CAS, survives restart without resurrecting deleted jobs', async () => {
    let database = new PluginDatabaseHost(owner, host);
    let store = createRelationalStateStore(database, [codec]);
    await host.start();
    await database.state.set(codec.key, { revision: 0, items: [{ id: 'one', state: 'unknown' }] });
    expect(await store.get(codec.key)).toEqual({ revision: 0, items: [{ id: 'one', state: 'unknown' }] });
    expect(await database.state.get(codec.key)).toBeUndefined();
    const second = createHost();
    const otherWriter = createRelationalStateStore(new PluginDatabaseHost(owner, second), [codec]);
    await second.start();
    try {
      await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? store : otherWriter).update<Book>(codec.key, old => ({ ...old!, revision: old!.revision + 1 }))));
    } finally { await second.stop(); }
    expect((await store.get<Book>(codec.key))?.revision).toBe(12);
    await store.delete(codec.key);
    await host.stop();
    host = createHost();
    database = new PluginDatabaseHost(owner, host);
    store = createRelationalStateStore(database, [codec]);
    await host.start();
    // Even an old backup value must not resurrect a deleted migrated book.
    await database.state.set(codec.key, { revision: 0, items: [{ id: 'old', state: 'pending' }] });
    expect(await store.get(codec.key)).toBeUndefined();
    expect(await database.models.get('jobs')!.select()).toEqual([]);
  });

  it('rolls back rows and revision together after a failed write', async () => {
    const database = new PluginDatabaseHost(owner, host);
    const store = createRelationalStateStore(database, [codec]);
    await host.start();
    const initial: Book = { revision: 1, items: [{ id: 'a', state: 'unknown' }] };
    await store.set(codec.key, initial);
    await expect(database.transaction(async transaction => {
      await transaction.model('jobs').delete().where({});
      await transaction.model('job_books').update({ revision: 2 }).where({ storage_id: 1 });
      throw new Error('injected failure');
    })).rejects.toThrow('injected failure');
    expect(await store.get(codec.key)).toEqual(initial);
  });

  it('isolates owners and disallows saved transaction models and queries after completion', async () => {
    const database = new PluginDatabaseHost(owner, host);
    const other = new PluginDatabaseHost(childPluginId(rootPluginId(), 'other'), host);
    const store = createRelationalStateStore(database, [codec]);
    const otherStore = createRelationalStateStore(other, [codec]);
    await host.start();
    await store.set(codec.key, { revision: 1, items: [{ id: 'a', state: 'unknown' }] });
    expect(await otherStore.get(codec.key)).toBeUndefined();
    let escaped!: DatabaseHostModel;
    let query: PromiseLike<unknown> | undefined;
    await database.transaction(async transaction => { escaped = transaction.model('jobs'); query = escaped.select(); });
    await expect(escaped.insert({ id: 'b', position: 0, state: 'pending' })).rejects.toThrow('closed');
    await expect(Promise.resolve(query)).rejects.toThrow('closed');
  });

  it('does not roll back an unrelated write queued on the same connection', async () => {
    const database = new PluginDatabaseHost(owner, host);
    createRelationalStateStore(database, [codec]);
    await host.start();
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const transaction = database.transaction(async transaction => {
      await transaction.model('jobs').insert({ id: 'rolled-back', state: 'unknown', position: 0 });
      entered(); await barrier; throw new Error('rollback');
    });
    await ready;
    const outside = database.models.get('jobs')!.insert({ id: 'kept', state: 'unknown', position: 0 });
    release(); await expect(transaction).rejects.toThrow('rollback'); await outside;
    expect((await database.models.get('jobs')!.select()).map(row => row.id)).toEqual(['kept']);
  });
  it('migrates SQL columns/indexes and commits usage and scheduled jobs across connections', async () => {
    host.define('agent_usage_turns', AGENT_USAGE_TURN_MODEL); host.define('agent_usage_calls', AGENT_USAGE_CALL_MODEL);
    host.define('agent_schedule_jobs', SCHEDULE_JOB_MODEL); host.define('agent_schedule_migration', SCHEDULE_JOB_MIGRATION_MODEL);
    host.define('migration_probe', { id: { type: 'integer', primary: true } });
    await host.start();
    const raw = host.getRawDatabase() as StructuredDatabase;
    await ensureDatabaseColumns(raw, 'migration_probe', { source: { type: 'text', nullable: true } });
    await ensureDatabaseIndex(raw, 'migration_probe', 'migration_probe_source', [{ name: 'source', text: true }]);
    await ensureDatabaseIndex(raw, 'migration_probe', 'migration_probe_source', [{ name: 'source', text: true }]);
    const request = { identity: { turnId: 'turn', traceId: 'trace' }, session: { key: 'key' }, origin: { kind: 'internal', source: 'test' }, principal: { subjectId: 'user' } } as TurnRequest;
    const collector = new AgentUsageCollector('owner', request, { provider: 'p', model: 'm' });
    collector.record({ type: 'usage', usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } });
    const record = collector.finish('completed');
    const usage = new DatabaseAgentUsageStore(host);
    await Promise.all([usage.save(record), usage.save(record)]);
    expect(await host.models.get('agent_usage_calls')!.select()).toHaveLength(1);
    const scheduler = new DatabaseScheduleJobStorage(host);
    await scheduler.activate(async () => ({ version: 1, jobs: [] }));
    const job = { id: 'job'.repeat(100), enabled: true, createdAt: 1, updatedAt: 1, schedule: { kind: 'every', everyMs: 60000 }, action: { kind: 'agent', prompt: 'text\0%' }, notify: { channel: 'silent' }, state: { retryCount: 0 } } as const;
    await scheduler.mutateJob(job.id, () => ({ job, result: undefined }));
    await Promise.all(Array.from({ length: 8 }, () => scheduler.mutateJob(job.id, current => ({ job: { ...current!, state: { retryCount: current!.state.retryCount! + 1 } }, result: undefined }))));
    expect(await scheduler.get(job.id)).toEqual({ ...job, locale: 'zh-CN', state: { retryCount: 8 } });
  });

  it('migrates reminder/RSS claims, receipts and pending summaries losslessly into separate rows', async () => {
    const db = new PluginDatabaseHost(owner, host);
    const reminders = createReminderState(db), rss = createAdministratorRssState(db);
    await host.start();
    const target = { endpoint: { adapter: 'root/slack', id: 'root/slack\0bot' }, kind: 'channel', id: 'room', parent: { kind: 'channel', id: 'parent' }, threadId: 'thread' };
    const receipts = [{ id: 'operation', fingerprint: 'f', taskId: 'task', operation: 'create' }];
    const reminderBook = { version: 1, revision: 'v', receipts, tasks: [{ id: 'task', creation: 'f', target, text: 'hello\0%', state: 'unknown', createdAt: 1, nextRunAt: 2, intervalMs: null, claimId: 'claim', lastRunAt: null, detail: 'unknown\0%' }] };
    const rssBook = { version: 2, revision: 'r', receipts, tasks: [{ id: 'task', creation: 'f', version: 'v', target, url: 'https://test.invalid/rss', state: 'unknown', createdAt: 1, claimId: 'claim', lastCheckAt: 3, lastRunAt: null, detail: 'pending', seen: ['id\0%'], quiet: { timezone: 'UTC', start: '22:00', end: '08:00' }, pending: { from: 1, to: 3, count: 2, countCapped: true, items: [{ key: 'id\0%', title: 'title\0%', link: 'https://test.invalid/' }] } }] };
    await db.state.set(ADMIN_REMINDER_STATE_KEY, reminderBook); await db.state.set(ADMIN_RSS_STATE_KEY, rssBook);
    expect(await reminders.get(ADMIN_REMINDER_STATE_KEY)).toEqual({ ...reminderBook, tasks: reminderBook.tasks.map(task => ({ ...task, locale: 'zh-CN' })) });
    expect(await rss.get(ADMIN_RSS_STATE_KEY)).toEqual({ ...rssBook, tasks: rssBook.tasks.map(task => ({ ...task, locale: 'zh-CN' })) });
    expect(await db.state.get(ADMIN_REMINDER_STATE_KEY)).toBeUndefined(); expect(await db.state.get(ADMIN_RSS_STATE_KEY)).toBeUndefined();
    expect(await db.models.get('admin_reminder_tasks')!.select()).toHaveLength(1);
    expect(await db.models.get('admin_rss_seen')!.select()).toHaveLength(1);
    expect(await db.models.get('admin_rss_pending_items')!.select()).toHaveLength(1);
    expect(await db.models.get('admin_rss_receipts')!.select()).toEqual([expect.objectContaining({ id: 'operation', task_id: 'task' })]);
  });

  it('adds reminder/RSS locale columns to old tables and retains captured languages across connections and restart', async () => {
    const target = { endpoint: { adapter: 'root/slack', id: 'root/slack\0bot' }, kind: 'channel' as const,
      id: 'room', parent: { kind: 'channel' as const, id: 'parent' }, threadId: 'thread' };
    const task = { id: 'legacy', target, text: '用户原文\0%', locale: 'zh-CN', createdAt: 1, nextRunAt: 2,
      intervalMs: null, claimId: 'claim', lastRunAt: null, detail: '历史状态\0%' };
    const reminderRow = { id: task.id, position: 0, ...encodeTaskTarget(target), content: encodeStorageIdentity(task.text),
      state: 'unknown', created_at: 1, next_run_at: 2, interval_ms: null, claim_id: 'claim', last_run_at: null,
      detail: encodeStorageIdentity(task.detail) };
    const specs = [
      { store: 'reminders' as const, key: REMINDER_STATE_KEY, table: 'reminder_tasks', header: 'reminder_tasks_book',
        row: { ...reminderRow, sender_id: encodeStorageIdentity('alice'), creation: null },
        book: { version: 1, tasks: [{ ...task, senderId: 'alice', status: 'unknown' }] } },
      { store: 'reminders' as const, key: ADMIN_REMINDER_STATE_KEY, table: 'admin_reminder_tasks', header: 'admin_reminder_tasks_book',
        row: { ...reminderRow, sender_id: null, creation: 'creation' },
        book: { version: 1, revision: 'version', receipts: [], tasks: [{ ...task, creation: 'creation', state: 'unknown' }] } },
      { store: 'rss' as const, key: ADMIN_RSS_STATE_KEY, table: 'admin_rss_tasks', header: 'admin_rss_book',
        row: { id: task.id, position: 0, ...encodeTaskTarget(target), creation: 'creation', version: 'version',
          url: encodeStorageIdentity('https://test.invalid/rss'), state: 'unknown', created_at: 1, claim_id: 'claim',
          last_check_at: 2, last_run_at: null, detail: encodeStorageIdentity(task.detail), seen_known: false, pending_kind: 'absent' },
        book: { version: 2, revision: 'version', receipts: [], tasks: [{ id: task.id, target, creation: 'creation', version: 'version',
          locale: 'zh-CN', url: 'https://test.invalid/rss', state: 'unknown', createdAt: 1, claimId: 'claim',
          lastCheckAt: 2, lastRunAt: null, detail: task.detail, seen: null }] } },
    ];
    const register = (database: PluginDatabaseHost) => ({ reminders: createReminderState(database), rss: createAdministratorRssState(database) });
    let db = new PluginDatabaseHost(owner, host);
    // Build the historical schema from the actual declarations, without their new columns.
    // All subsequent startup/migration/query operations use the real SQL implementation.
    const define = host.define.bind(host);
    const oldSchema = vi.spyOn(host, 'define').mockImplementation((name, definition, options) => {
      define(name, Object.fromEntries(Object.entries(definition).filter(([column]) => !options?.addColumns?.includes(column))));
    });
    try { register(db); } finally { oldSchema.mockRestore(); }
    await host.start();
    await db.transaction(async transaction => {
      for (const spec of specs) {
        await transaction.model(spec.header).insert({ version: spec.book.version, revision: 'version',
          storage_id: 1, storage_revision: 'legacy-revision', storage_present: true, storage_expires_at: null });
        await transaction.model(spec.table).insert(spec.row);
      }
    });
    await host.stop(); host = createHost(); db = new PluginDatabaseHost(owner, host);
    const stores = register(db);
    await host.start();
    for (const spec of specs) {
      expect(await db.models.get(spec.table)!.select('id', 'locale', 'detail_key')).toEqual([{ id: 'legacy', locale: null, detail_key: null }]);
      expect(await stores[spec.store].get(spec.key)).toEqual(spec.book);
    }
    const books = specs.map(spec => ({ ...spec, english: { ...spec.book,
      tasks: [...spec.book.tasks, { ...spec.book.tasks[0]!, id: 'english', locale: 'en' }] } }));
    for (const spec of books) await stores[spec.store].set(spec.key, spec.english);
    const second = createHost();
    const secondStores = register(new PluginDatabaseHost(owner, second));
    try {
      await second.start();
      for (const spec of books) expect(await secondStores[spec.store].get(spec.key)).toEqual(spec.english);
    } finally { await second.stop(); }
    await host.stop(); host = createHost();
    const restarted = register(new PluginDatabaseHost(owner, host));
    await host.start();
    for (const spec of books) expect(await restarted[spec.store].get(spec.key)).toEqual(spec.english);
  });

  it('backfills canonical message identities and inbox direction without changing replay data', async () => {
    const without = (model: Record<string, unknown>, added: Record<string, unknown>) => Object.fromEntries(Object.entries(model).filter(([key]) => !(key in added)));
    host.define('conversation_events', without(CONVERSATION_EVENT_MODEL, CONVERSATION_EVENT_QUERY_MODEL));
    host.define('conversation_event_cursors', CONVERSATION_CURSOR_MODEL);
    host.define(INBOX_TABLE_MESSAGE, without(INBOX_MESSAGE_DEFINITION, INBOX_MESSAGE_QUERY_COLUMNS));
    await host.start();
    const conversation = { endpoint: { adapter: 'slack', id: 'bot\0main' }, kind: 'channel' as const, id: 'room', parent: { kind: 'channel' as const, id: 'parent' }, threadId: 'thread' };
    const event: ConversationEvent = { type: 'message.created', eventId: 'event', conversation, timestamp: 1,
      message: { ref: { conversation, id: 'message' }, actor: { id: 'alice' }, segments: [{ type: 'text', data: { text: 'hello' } }], timestamp: 1 } };
    await host.models.get('conversation_events')!.insert({ event_id: 'event', conversation_key: 'old-key', message_key: 'old-message-key', event_json: JSON.stringify(event), time: 1 });
    await host.models.get(INBOX_TABLE_MESSAGE)!.insert({ adapter: 'slack', endpoint_id: 'main', platform_message_id: 'message', channel_id: 'room', channel_type: 'channel', sender_id: 'alice', sender_payload: '{}', content: 'hello', created_at: 1, raw: JSON.stringify({ $console: 'zhin.message-observation/1', direction: 'inbound', conversation }) });
    const raw = host.getRawDatabase() as StructuredDatabase;
    await migrateConversationColumns(raw); await migrateInboxColumns(raw);
    const row = (await host.models.get('conversation_events')!.select())[0]!;
    expect(row).toMatchObject({ event_json: JSON.stringify(event), conversation_key: 'old-key', endpoint_id: 'k1:bot%00main', parent_id: 'k1:parent', thread_id: 'k1:thread', actor_id: 'k1:alice' });
    expect((await host.models.get(INBOX_TABLE_MESSAGE)!.select())[0]).toMatchObject({ direction: 'inbound', thread_id: 'k1:thread', endpoint_capability_id: 'k1:bot%00main' });
    const events = new DatabaseConversationEventStore(host.models.get('conversation_events')! as never, host.models.get('conversation_event_cursors')! as never);
    const fresh = { ...event, eventId: 'new' };
    await events.append(fresh); expect(await events.getMessage(event.message.ref)).toEqual(event.message);
  });

  it('reads one page of a Console conversation through the channel index', async () => {
    defineInboxTables(host);
    await host.start();
    const raw = host.getRawDatabase() as StructuredDatabase;
    await migrateInboxColumns(raw);
    const messages = host.models.get(INBOX_TABLE_MESSAGE)!;
    const segments = (reply?: string) => JSON.stringify({ $console: 'zhin.message-observation/1', direction: 'inbound',
      segments: [...(reply ? [{ type: 'reply', data: { message_id: reply } }] : []), { type: 'text', data: { text: 'x' } }] });
    // A platform id seen twice in the conversation resolves to its newest message.
    await messages.insert({ adapter: 'icqq', endpoint_id: 'bot', platform_message_id: 'm1', channel_id: 'g', channel_type: 'group',
      sender_id: 'u', sender_name: 'older', sender_payload: '{}', content: 'older', raw: segments(), created_at: 1 });
    const replies: Record<number, string> = { 28: 'm1', 29: '3' };
    for (let index = 1; index <= 30; index += 1) {
      await messages.insert({ adapter: 'icqq', endpoint_id: 'bot', platform_message_id: `m${index}`, channel_id: 'g', channel_type: 'group',
        sender_id: 'u', sender_name: `user ${index}`, sender_payload: '{}', content: `text ${index}`, raw: segments(replies[index]), created_at: index * 1000 });
    }
    // Records how many rows each select returns.
    const read: number[] = [];
    const watch = (selection: any): any => new Proxy(selection, { get(target, key) {
      if (key === 'then') return (done: any, failed: any) => Promise.resolve(target).then(rows => { read.push(rows.length); return rows; }).then(done, failed);
      const value = target[key];
      return typeof value === 'function' ? (...args: unknown[]) => watch(value.apply(target, args)) : value;
    } });
    const databaseHost = { started: true, models: { get: (name: string) => ({ select: () => watch(host.models.get(name)!.select()) }) } };
    const page = async (extra: Record<string, unknown> = {}) => {
      const result = await dispatchExtendedConsoleRpc('inbox.messages',
        { adapter: 'icqq', endpointKey: 'bot', channelId: 'g', channelType: 'group', limit: 3, ...extra }, { databaseHost } as never);
      return (result as { data: { messages: { id: number; segments: { data: Record<string, unknown> }[] }[] } }).data.messages;
    };
    const latest = await page();
    expect(latest.map(row => row.id)).toEqual([31, 30, 29]);
    // Quoted messages outside the page are looked up, by platform id or by inbox row id.
    expect(latest[1]!.segments[0]!.data).toMatchObject({ senderName: 'user 2', summary: 'text 2' });
    expect(latest[2]!.segments[0]!.data).toMatchObject({ senderName: 'user 1', summary: 'text 1' });
    expect((await page({ beforeTs: 28_000, beforeId: 29 })).map(row => row.id)).toEqual([28, 27, 26]);
    // Cursors outside an INTEGER column's range or with a fraction still page.
    expect((await page({ beforeId: Number.MAX_SAFE_INTEGER })).map(row => row.id)).toEqual([31, 30, 29]);
    expect((await page({ beforeId: 2.5, beforeTs: 2000.5 })).map(row => row.id)).toEqual([2, 1]);
    expect(read.length).toBeGreaterThan(4);
    expect(Math.max(...read)).toBe(3);
    if (dialect !== 'sqlite') return;
    for (const [sql, index] of [
      [`SELECT * FROM "${INBOX_TABLE_MESSAGE}" WHERE "adapter" = ? AND "channel_id" = ? ORDER BY "created_at" DESC LIMIT 3`, 'inbox_message_channel_time'],
      [`SELECT * FROM "${INBOX_TABLE_MESSAGE}" WHERE "channel_id" = ? AND "platform_message_id" = ? ORDER BY "created_at" DESC LIMIT 1`, 'inbox_message_platform_id'],
      ['SELECT * FROM "unified_inbox_reaction" WHERE "channel_id" = ? ORDER BY "created_at" DESC LIMIT 5000', 'inbox_reaction_channel_time'],
    ] as const) {
      const plan = (await raw.query<Record<string, unknown>[]>(`EXPLAIN QUERY PLAN ${sql}`, Array(sql.split('?').length - 1).fill('x'))).map(row => String(row.detail)).join('; ');
      expect(plan).toContain(`SEARCH`); expect(plan).toContain(index); expect(plan).not.toContain('TEMP B-TREE');
    }
  });

});

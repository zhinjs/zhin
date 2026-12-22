import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabaseHost, migrateConversationColumns, migrateInboxColumns } from '@zhin.js/core/runtime';
import { CONVERSATION_EVENT_MODEL, DatabaseConversationEventStore, type ConversationEvent } from '@zhin.js/im-contract';
import { defineInboxTables } from '@zhin.js/kernel';
import type { StructuredDatabase } from '@zhin.js/database';
import { HistoryRetention, resolveHistoryRetentionDays } from '../../src/instance/history-retention.js';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 22);

describe('database.historyRetentionDays', () => {
  it('is off unless configured', () => {
    for (const document of [undefined, {}, { database: {} }, { database: { historyRetentionDays: null } }, { database: { historyRetentionDays: '' } }]) {
      expect(resolveHistoryRetentionDays(document)).toBeUndefined();
    }
  });
  it('accepts a positive integer, also from an environment variable', () => {
    expect(resolveHistoryRetentionDays({ database: { historyRetentionDays: 90 } })).toBe(90);
    expect(resolveHistoryRetentionDays({ database: { historyRetentionDays: '90' } })).toBe(90);
  });
  it.each([0, -1, 1.5, 'soon', true, [30], {}])('refuses %j instead of guessing what to delete', value => {
    expect(() => resolveHistoryRetentionDays({ database: { historyRetentionDays: value } })).toThrow(/historyRetentionDays/);
  });
});

const dialects = ['sqlite', ...(process.env.ZHIN_TEST_STRUCTURED_SQL === '1' ? ['mysql', 'pg'] : [])];
describe.each(dialects)('chat history retention (%s)', dialect => {
  let directory: string;
  let host: ReturnType<typeof createDatabaseHost>;
  const conversation = { endpoint: { adapter: 'root/sandbox', id: 'bot' }, kind: 'group' as const, id: 'room' };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'zhin-retention-'));
    host = createDatabaseHost(dialect === 'sqlite' ? { dialect, filename: join(directory, 'db.sqlite') } : {
      dialect, host: '127.0.0.1', port: Number(process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PORT' : 'ZHIN_TEST_MYSQL_PORT']),
      user: 'zhin', password: process.env[dialect === 'pg' ? 'ZHIN_TEST_PG_PASSWORD' : 'ZHIN_TEST_MYSQL_PASSWORD'] ?? 'zhin', database: 'zhin_test', pool: { max: 3 },
    });
    host.define('conversation_events', CONVERSATION_EVENT_MODEL);
    defineInboxTables(host);
    await host.start();
    await migrateConversationColumns(host.getRawDatabase() as StructuredDatabase);
    await migrateInboxColumns(host.getRawDatabase() as StructuredDatabase);
  });
  afterEach(async () => {
    if (dialect !== 'sqlite' && host.started) {
      const raw = host.getRawDatabase() as StructuredDatabase;
      for (const table of host.tables()) await raw.query(`DROP TABLE IF EXISTS ${dialect === 'mysql' ? '`' + table + '`' : '"' + table + '"'}`);
    }
    await host.stop(); await rm(directory, { recursive: true, force: true });
  });

  function created(id: string, timestamp: number): ConversationEvent {
    return { type: 'message.created', eventId: `created:${id}`, timestamp, conversation,
      message: { ref: { conversation, id }, actor: { id: 'alice' }, segments: [{ type: 'text', data: { text: id } }], timestamp } };
  }
  async function seed(days: readonly number[]) {
    const store = new DatabaseConversationEventStore(host.models.get('conversation_events') as never);
    for (const [index, age] of days.entries()) {
      const at = now - age * DAY;
      await store.append(created(`m${index}`, at));
      const row = { adapter: 'root/sandbox', endpoint_id: 'bot', channel_id: 'room', channel_type: 'group', platform_message_id: `m${index}`, created_at: at };
      await host.models.get('unified_inbox_message')!.insert({ ...row, sender_id: 'alice', sender_payload: '{}', content: `m${index}` });
      await host.models.get('unified_inbox_reaction')!.insert({ ...row, reaction: '👍', operation: 'added' });
    }
    return store;
  }
  const count = async (table: string) => (await host.models.get(table)!.select('id')).length;

  it('deletes only what is older than the configured days and leaves the rest readable', async () => {
    const store = await seed([100, 91, 89, 1]);
    const retention = new HistoryRetention(host, 90, () => now);
    await retention.prune();
    for (const table of ['conversation_events', 'unified_inbox_message', 'unified_inbox_reaction']) expect(await count(table)).toBe(2);
    expect((await store.listMessages(conversation, undefined, 10)).map(entry => entry.message.ref.id)).toEqual(['m2', 'm3']);
    // Row ids are read positions: they are never handed out again.
    expect((await store.append(created('m9', now))).sequence).toBeGreaterThan(4);
    await retention.dispose();
  });

  it('works through a backlog larger than one batch, past a row stored out of time order', async () => {
    const model = host.models.get('unified_inbox_reaction')!;
    const raw = host.getRawDatabase() as StructuredDatabase;
    const row = { adapter: 'a', endpoint_id: 'bot', channel_id: 'room', channel_type: 'group', reaction: 'x', operation: 'added' };
    const columns = [...Object.keys(row), 'platform_message_id', 'created_at'];
    const quote = (name: string) => dialect === 'mysql' ? `\`${name}\`` : `"${name}"`;
    const values = Array.from({ length: 1_203 }, (_, index) =>
      `(${[...Object.values(row).map(value => `'${value}'`), `'m${index}'`, now - (index > 0 && index < 1_201 ? 40 : 1) * DAY].join(',')})`);
    await raw.query(`INSERT INTO ${quote('unified_inbox_reaction')} (${columns.map(quote).join(',')}) VALUES ${values.join(',')}`);
    await new HistoryRetention(host, 30, () => now).prune();
    expect((await model.select('platform_message_id')).map(entry => entry.platform_message_id)).toEqual(['m0', 'm1201', 'm1202']);
  });

  it('keeps everything when it is not configured', async () => {
    await seed([4_000, 1]);
    const retention = new HistoryRetention(host, undefined, () => now);
    retention.start(); await retention.prune(); await retention.dispose();
    expect(await count('conversation_events')).toBe(2);
    expect(await count('unified_inbox_message')).toBe(2);
  });

  it('stops with the instance', async () => {
    await seed([100]);
    const retention = new HistoryRetention(host, 30, () => now);
    await retention.dispose();
    retention.start(); await retention.prune();
    expect(await count('conversation_events')).toBe(1);
  });
});

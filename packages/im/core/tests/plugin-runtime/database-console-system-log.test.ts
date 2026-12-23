import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineSystemLogTable, insertSystemLogRow, SYSTEM_LOG_TABLE } from '@zhin.js/kernel';
import { createDatabaseHost } from '../../src/plugin-runtime/im/host/database-host-installer.js';

// `db:select` only needs `ops.database.read` (viewers have it); rows stored before the instance
// masked them still hold the original text.
describe('DatabaseHostConsole.select on SystemLog', () => {
  let host: ReturnType<typeof createDatabaseHost>;
  beforeEach(async () => {
    host = createDatabaseHost({ dialect: 'sqlite', filename: ':memory:' });
    defineSystemLogTable(host);
    host.define('notes', { id: { type: 'integer', primary: true }, message: { type: 'text' } });
    await host.start();
    const row = (message: string, level = 'info') => insertSystemLogRow(host, { level, name: 'App', message, source: 'App', timestamp: new Date(1_000) });
    await row('b login token=S3CRET ok', 'warn');
    await row('a plain');
    await row('c token=[redacted]');
    await host.models.get('notes')!.insert({ id: 1, message: 'token=mine' });
  });
  afterEach(() => host.stop());

  const messages = (result: { rows: readonly unknown[] }) => result.rows.map(row => (row as { message: string }).message);
  const select = (where?: Record<string, unknown>, orderBy?: { column: string; direction: 'asc' | 'desc' }, page = 1, size = 10) =>
    host.console!.select(SYSTEM_LOG_TABLE, page, size, where, orderBy);

  it('masks rows on the way out and leaves the stored rows and other tables alone', async () => {
    const all = await select();
    expect(messages(all)).toEqual(['b login token=[redacted] ok', 'a plain', 'c token=[redacted]']);
    expect(all.total).toBe(3);
    const warned = await select({ level: 'warn' }, { column: 'timestamp', direction: 'desc' });
    expect(messages(warned)).toEqual(['b login token=[redacted] ok']);
    const stored = await host.models.get(SYSTEM_LOG_TABLE)!.select('message').where({ id: 1 });
    expect(stored).toEqual([{ message: 'b login token=S3CRET ok' }]);
    expect(messages(await host.console!.select('notes', 1, 10))).toEqual(['token=mine']);
  });

  it('does not let a filter or a sort on log text reveal a stored secret', async () => {
    for (const where of [
      { message: { $like: '%S3C%' } },
      { $or: [{ level: 'none' }, { message: { $like: '%token=S%' } }] },
      { $and: [{ level: 'warn' }, { $not: { message: { $like: '%zzz%' } } }] },
    ]) expect(await select(where)).toMatchObject({ rows: [], total: 0 });
    expect(messages(await select(undefined, { column: 'message', direction: 'desc' }))).toEqual(['c token=[redacted]', 'a plain']);
  });

  it('still filters, sorts and pages text columns', async () => {
    const where = { message: { $like: '%a%' } };
    const order = { column: 'message', direction: 'asc' } as const;
    expect(messages(await select(where, order, 1, 1))).toEqual(['a plain']);
    const second = await select(where, order, 2, 1);
    expect(messages(second)).toEqual(['c token=[redacted]']);
    expect(second).toMatchObject({ total: 2, page: 2, pageSize: 1 });
  });
});

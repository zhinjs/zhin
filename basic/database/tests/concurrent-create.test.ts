import { describe, expect, it, vi } from 'vitest';
import { PG } from '../src/dialects/pg.js';
import { Sqlite } from '../src/dialects/sqlite.js';
import { ensureDatabaseColumns, type StructuredDatabase } from '../src/structured-schema.js';

const failure = (code: string) => Object.assign(new Error(code), { code });

/** The real races run in concurrent-start.live.test.ts; these cover the paths a race cannot force. */
describe('creating a table another instance creates at the same time', () => {
  function database(...errors: Error[]) {
    const db = new PG<Record<string, object>>({});
    vi.spyOn(db.dialect, 'isConnected').mockReturnValue(true);
    const query = vi.spyOn(db.dialect, 'query');
    for (const error of errors) query.mockRejectedValueOnce(error);
    query.mockResolvedValue([] as never);
    return { query, create: async () => { await db.create('jobs', { id: { type: 'integer' } } as never); } };
  }

  it.each(['23505', '42P07', '42710'])('runs the statement again after %s', async (code) => {
    const { query, create } = database(failure(code));
    await create();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('gives up on a conflict that never clears and on any other error', async () => {
    const lasting = database(...Array.from({ length: 9 }, () => failure('42P07')));
    await expect(lasting.create()).rejects.toMatchObject({ code: '42P07' });
    expect(lasting.query).toHaveBeenCalledTimes(5);
    const denied = database(failure('42501'));
    await expect(denied.create()).rejects.toMatchObject({ code: '42501' });
    expect(denied.query).toHaveBeenCalledTimes(1);
  });

  it('reports the conflict, not the aborted transaction it left behind', async () => {
    await expect(database(failure('23505'), failure('25P02')).create()).rejects.toMatchObject({ code: '23505' });
  });
});

it('accepts a column another instance added meanwhile, but reports any other failure', async () => {
  const db = new Sqlite<Record<string, object>>({ filename: ':memory:' });
  await db.start();
  try {
    await db.query('CREATE TABLE jobs (id INTEGER)');
    const structured = db as unknown as StructuredDatabase;
    const alter = db.alter.bind(db);
    vi.spyOn(db, 'alter').mockImplementationOnce(((table: string, change: never) => ({
      then: (resolve: () => void, reject: (error: unknown) => void) => {
        db.query('ALTER TABLE jobs ADD COLUMN locale TEXT').then(() => alter(table, change)).then(resolve, reject);
      },
    })) as never);
    await ensureDatabaseColumns(structured, 'jobs', { locale: { type: 'text' } });
    vi.spyOn(db, 'alter').mockImplementationOnce((() => Promise.reject(new Error('disk full'))) as never);
    await expect(ensureDatabaseColumns(structured, 'jobs', { other: { type: 'text' } })).rejects.toThrow('disk full');
  } finally {
    await db.stop();
  }
});

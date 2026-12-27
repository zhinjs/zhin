import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MySQL } from '../src/dialects/mysql.js';
import { PG } from '../src/dialects/pg.js';
import { ensureDatabaseColumns, ensureDatabaseIndex, type StructuredDatabase } from '../src/structured-schema.js';
import type { Column } from '../src/types.js';

const live = process.env.ZHIN_TEST_EXTERNAL_DATABASES === '1';
const INSTANCES = 6;
const ROUNDS = 5;
const TABLES = Array.from({ length: 8 }, (_, index) => `zhin_live_race_${index}`);
const COLUMNS: Record<string, Column> = {
  id: { type: 'integer', primary: true, autoIncrement: true },
  name: { type: 'text', unique: true, nullable: false },
  created_at: { type: 'bigint', nullable: false },
};
const ADDED: Record<string, Column> = {
  extra_text: { type: 'text' },
  extra_number: { type: 'integer' },
};
const definitions = Object.fromEntries(TABLES.map(table => [table, COLUMNS]));

const mysqlConfig = {
  host: process.env.ZHIN_TEST_MYSQL_HOST ?? '127.0.0.1',
  port: Number(process.env.ZHIN_TEST_MYSQL_PORT ?? 33306),
  user: process.env.ZHIN_TEST_MYSQL_USER ?? 'zhin',
  password: process.env.ZHIN_TEST_MYSQL_PASSWORD ?? 'zhin',
  database: process.env.ZHIN_TEST_MYSQL_DATABASE ?? 'zhin_test',
};
const pgConfig = {
  host: process.env.ZHIN_TEST_PG_HOST ?? '127.0.0.1',
  port: Number(process.env.ZHIN_TEST_PG_PORT ?? 35432),
  user: process.env.ZHIN_TEST_PG_USER ?? 'zhin',
  password: process.env.ZHIN_TEST_PG_PASSWORD ?? 'zhin',
  database: process.env.ZHIN_TEST_PG_DATABASE ?? 'zhin_test',
};

/** Every failure, not only the first one, so a broken round says how many instances it hit. */
async function failuresOf(work: readonly Promise<unknown>[]): Promise<string[]> {
  const results = await Promise.allSettled(work);
  return results.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : []);
}

describe.skipIf(!live).each([
  { name: 'mysql', create: (tables: object) => new MySQL(mysqlConfig, tables as never) },
  { name: 'postgresql', create: (tables: object) => new PG(pgConfig, tables as never) },
])('instances starting together on one $name database', ({ create }) => {
  const open = (tables: object) => create(tables) as unknown as StructuredDatabase;

  async function dropTables(): Promise<void> {
    const admin = open({});
    await admin.start();
    const quote = admin.dialectName === 'mysql' ? '`' : '"';
    for (const table of TABLES) await admin.query(`DROP TABLE IF EXISTS ${quote}${table}${quote}`);
    await admin.stop();
  }

  beforeEach(dropTables);
  afterAll(dropTables);

  it('creates the declared tables, added columns and indexes exactly once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await dropTables();
      const instances = Array.from({ length: INSTANCES }, () => open(definitions));
      try {
        expect(await failuresOf(instances.map(instance => instance.start())), `tables, round ${round}`).toEqual([]);
        expect(await failuresOf(instances.map(async (instance) => {
          for (const table of TABLES) await ensureDatabaseColumns(instance, table, ADDED);
        })), `columns, round ${round}`).toEqual([]);
        expect(await failuresOf(instances.map(async (instance) => {
          for (const table of TABLES) await ensureDatabaseIndex(instance, table, `${table}_created`, [{ name: 'created_at' }]);
        })), `indexes, round ${round}`).toEqual([]);
        const [first, second] = instances;
        await first!.model(TABLES[0]!).insert({ name: 'one', created_at: 1, extra_text: 'x', extra_number: 2 });
        await expect(second!.model(TABLES[0]!).select()).resolves.toEqual([
          expect.objectContaining({ id: 1, name: 'one', extra_text: 'x', extra_number: 2 }),
        ]);
      } finally {
        await Promise.all(instances.map(instance => instance.isStarted ? instance.stop() : undefined));
      }
    }
  }, 60_000);

  it('repairs a missing auto increment once and continues after the existing rows', async () => {
    const [table] = TABLES as [string];
    for (let round = 0; round < ROUNDS; round += 1) {
      await dropTables();
      const legacy = open({});
      await legacy.start();
      const quoted = legacy.dialectName === 'mysql' ? `\`${table}\`` : `"${table}"`;
      await legacy.query(`CREATE TABLE ${quoted} (id INTEGER PRIMARY KEY, name VARCHAR(64) NOT NULL, created_at INTEGER NOT NULL)`);
      await legacy.query(`INSERT INTO ${quoted} (id, name, created_at) VALUES (7, 'old', 1)`);
      await legacy.stop();
      const instances = Array.from({ length: INSTANCES }, () => open({ [table]: COLUMNS }));
      try {
        expect(await failuresOf(instances.map(async (instance, index) => {
          await instance.start();
          await instance.model(table).insert({ name: `new-${index}`, created_at: 2 });
        })), `round ${round}`).toEqual([]);
        const rows = await instances[0]!.model(table).select('id').orderBy('id');
        expect(rows.map(row => Number(row.id))).toEqual([7, 8, 9, 10, 11, 12, 13]);
      } finally {
        await Promise.all(instances.map(instance => instance.isStarted ? instance.stop() : undefined));
      }
    }
  }, 60_000);
});

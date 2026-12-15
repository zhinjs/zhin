import { describe, expect, it, vi } from 'vitest';
import {
  RelatedDatabase,
  SQLiteDialect,
} from '../src/index.js';
import { MySQLDialect } from '../src/dialects/mysql.js';
import { PostgreSQLDialect } from '../src/dialects/pg.js';

describe('audit fixes: SQL $or precedence and pooled transaction release', () => {
  it('wraps $or sub-clauses in outer parentheses when combined with AND conditions', () => {
    const db = new RelatedDatabase(new PostgreSQLDialect({}), {
      items: {
        id: { type: 'integer', primary: true },
        status: { type: 'text' },
        role: { type: 'text' },
        owner: { type: 'boolean' },
      },
    });

    const { query, params } = db.buildQuery({
      type: 'select',
      tableName: 'items',
      conditions: {
        status: 'active',
        $or: [{ role: 'admin' }, { owner: true }],
      },
    });

    expect(query).toBe(
      'SELECT * FROM "items" WHERE "status" = $1 AND (("role" = $2) OR ("owner" = $3))',
    );
    expect(params).toEqual(['active', 'admin', true]);
  });

  it('handles single-clause $or cleanly in SQL WHERE clause', () => {
    const db = new RelatedDatabase(new PostgreSQLDialect({}), {
      items: {
        status: { type: 'text' },
        role: { type: 'text' },
      },
    });

    const { query, params } = db.buildQuery({
      type: 'select',
      tableName: 'items',
      conditions: {
        status: 'active',
        $or: [{ role: 'admin' }],
      },
    });

    expect(query).toBe('SELECT * FROM "items" WHERE "status" = $1 AND (("role" = $2))');
    expect(params).toEqual(['active', 'admin']);
  });

  it('evaluates a = 1 AND (b = 2 OR c = 3) accurately on SQLite without precedence bypass', async () => {
    const db = new RelatedDatabase(new SQLiteDialect({ filename: ':memory:' }), {
      records: {
        id: { type: 'integer', primary: true },
        a: { type: 'integer' },
        b: { type: 'integer' },
        c: { type: 'integer' },
      },
    });
    await db.start();
    try {
      const records = db.model('records');
      await records.insert({ id: 1, a: 1, b: 2, c: 0 });
      await records.insert({ id: 2, a: 1, b: 0, c: 3 });
      await records.insert({ id: 3, a: 0, b: 0, c: 3 });

      const matched = await records.select().where({
        a: 1,
        $or: [{ b: 2 }, { c: 3 }],
      });

      expect(matched.map((row: any) => row.id).sort()).toEqual([1, 2]);
    } finally {
      await db.stop();
    }
  });

  it('does not double-release pooled PG client when COMMIT fails and rolls back safely', async () => {
    const events: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        events.push(sql);
        if (sql === 'COMMIT') throw new Error('serialization failure');
        return { rows: [] };
      }),
      release: vi.fn(() => {
        events.push('RELEASE');
      }),
    };

    const dialect = new PostgreSQLDialect({ pool: { max: 5 } }) as any;
    dialect.usePool = true;
    dialect.pool = { connect: vi.fn(async () => client) };
    dialect.isConnected = () => true;

    const db = new RelatedDatabase(dialect, {});

    await expect(
      db.transaction(async () => 'ok'),
    ).rejects.toThrow('serialization failure');

    expect(events).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK', 'RELEASE']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('preserves the original COMMIT error when pooled PG ROLLBACK also fails', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'COMMIT') throw new Error('commit failed');
        if (sql === 'ROLLBACK') throw new Error('connection lost');
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const dialect = new PostgreSQLDialect({ pool: { max: 5 } }) as any;
    dialect.usePool = true;
    dialect.pool = { connect: vi.fn(async () => client) };
    dialect.isConnected = () => true;

    const db = new RelatedDatabase(dialect, {});

    await expect(
      db.transaction(async () => 'ok'),
    ).rejects.toThrow('commit failed');

    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('does not run ROLLBACK or double-release on pooled PG client after successful COMMIT', async () => {
    const events: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        events.push(sql);
        return { rows: [] };
      }),
      release: vi.fn(() => {
        events.push('RELEASE');
      }),
    };

    const dialect = new PostgreSQLDialect({ pool: { max: 5 } }) as any;
    dialect.usePool = true;
    dialect.pool = { connect: vi.fn(async () => client) };

    const trx = await dialect.beginTransaction();
    await trx.commit();
    await trx.rollback();

    expect(events).toEqual(['BEGIN', 'COMMIT', 'RELEASE']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('does not double-release pooled MySQL connection when COMMIT fails and rolls back safely', async () => {
    const events: string[] = [];
    const connection = {
      beginTransaction: vi.fn(async () => { events.push('BEGIN'); }),
      commit: vi.fn(async () => {
        events.push('COMMIT');
        throw new Error('mysql commit failed');
      }),
      rollback: vi.fn(async () => { events.push('ROLLBACK'); }),
      release: vi.fn(() => { events.push('RELEASE'); }),
    };

    const dialect = new MySQLDialect({ pool: { connectionLimit: 5 } }) as any;
    dialect.usePool = true;
    dialect.pool = { getConnection: vi.fn(async () => connection) };
    dialect.isConnected = () => true;

    const db = new RelatedDatabase(dialect, {});

    await expect(
      db.transaction(async () => 'ok'),
    ).rejects.toThrow('mysql commit failed');

    expect(events).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK', 'RELEASE']);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});

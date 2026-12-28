import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySQL } from '../src/dialects/mysql.js';

const driver = vi.hoisted(() => ({ connections: [] as any[], connect: async (): Promise<void> => undefined }));

/** The parts of mysql2 that matter once a connection drops: `connection` is its callback core. */
vi.mock('mysql2/promise', async () => {
  const { EventEmitter } = await import('node:events');
  class Connection extends EventEmitter {
    readonly sent: string[] = [];
    readonly connection = Object.assign(new EventEmitter(), { _closing: false, execute: (sql: string) => this.stream(sql) });
    ended = false;
    /** mysql2 reports a drop on 'error' only when no query with a callback was running. */
    drop(event = true): void {
      this.connection._closing = true;
      if (!event) return;
      const error = new Error('Connection lost');
      if (this.connection.listenerCount('error')) this.connection.emit('error', error);
      this.emit('error', error);
    }
    async execute(sql: string): Promise<unknown> {
      if (this.connection._closing) throw new Error('closed state');
      this.sent.push(sql);
      return [[], []];
    }
    query(sql: string) { return this.execute(sql); }
    beginTransaction() { return this.execute('BEGIN'); }
    commit() { return this.execute('COMMIT'); }
    rollback() { return this.execute('ROLLBACK'); }
    stream(sql: string) { this.sent.push(sql); return new EventEmitter(); }
    async end(): Promise<void> { this.ended = true; }
  }
  return {
    createConnection: async () => {
      await driver.connect();
      const connection = new Connection();
      driver.connections.push(connection);
      return connection;
    },
  };
});

const sentUser = (connection: any): string[] => connection.sent.filter((sql: string) => /^(?:INSERT|BEGIN|COMMIT|ROLLBACK)/u.test(sql));

beforeEach(() => {
  driver.connections.length = 0;
  driver.connect = async () => undefined;
});

async function started(): Promise<MySQL<any>> {
  const db = new MySQL<any>({});
  await db.start();
  return db;
}

describe('MySQL connection loss', () => {
  it.each([{ event: true }, { event: false }])('reconnects once after a drop (error event: $event)', async ({ event }) => {
    const db = await started();
    expect(() => driver.connections[0].drop(event)).not.toThrow();
    await Promise.all([db.query('INSERT 1'), db.query('INSERT 2')]);
    expect(driver.connections).toHaveLength(2);
    expect(sentUser(driver.connections[1])).toEqual(['INSERT 1', 'INSERT 2']);
    await db.stop();
    expect(driver.connections[1].ended).toBe(true);
  });

  it('rejects queries while the server is away and recovers with a later one', async () => {
    const db = await started();
    driver.connections[0].drop();
    const connect = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    driver.connect = connect;
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
    try {
      // Queued queries share the failed attempt.
      const queued = await Promise.allSettled([db.query('INSERT 1'), db.query('INSERT 2')]);
      for (const result of queued) expect(String((result as PromiseRejectedResult).reason)).toMatch(/重新连接失败.*ECONNREFUSED/u);
      expect(connect).toHaveBeenCalledTimes(1);
      driver.connect = async () => undefined;
      now.mockReturnValue(1_001_000);
      await db.query('INSERT 3');
      expect(sentUser(driver.connections[1])).toEqual(['INSERT 3']);
      await db.stop();
    } finally {
      now.mockRestore();
    }
  });

  it('never continues a transaction on the replacement connection', async () => {
    const db = await started();
    await expect(db.transaction(async trx => {
      await trx.query('INSERT 1');
      driver.connections[0].drop();
      await trx.query('INSERT 2').catch(() => undefined);
      await trx.query('INSERT 3').catch(() => undefined);
    })).rejects.toThrow('closed state');
    await db.transaction(async trx => { await trx.query('INSERT 4'); });
    expect(sentUser(driver.connections[0])).toEqual(['BEGIN', 'INSERT 1']);
    expect(sentUser(driver.connections[1])).toEqual(['BEGIN', 'INSERT 4', 'COMMIT']);
    await db.stop();
  });

  it('rejects a row-capped statement whose connection drops while it runs', async () => {
    const db = await started();
    await expect(db.transaction(async trx => {
      const running = trx.queryStatement('SELECT 1', { maxRows: 1 });
      driver.connections[0].drop();
      await running;
    })).rejects.toThrow('Connection lost');
    await expect(db.transaction(async trx => {
      driver.connections[1].drop();
      await trx.queryStatement('SELECT 1', { maxRows: 1 });
    })).rejects.toThrow('MySQL 连接已断开');
    await db.query('INSERT 1');
    expect(sentUser(driver.connections[2])).toEqual(['INSERT 1']);
    await db.stop();
  });

  it('closes a connection that finishes reconnecting after the database stopped', async () => {
    const db = await started();
    driver.connections[0].drop();
    let finish!: () => void;
    driver.connect = () => new Promise<void>(resolve => { finish = resolve; });
    const pending = expect(db.query('INSERT 1')).rejects.toThrow('MySQL 连接已关闭');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await db.stop();
    finish();
    await pending;
    expect(driver.connections[1].ended).toBe(true);
  });
});

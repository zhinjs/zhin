import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PG } from '../src/dialects/pg.js';

/** Stand-ins for `pg` that keep its contract: a dropped client emits 'error' and refuses queries. */
const driver = vi.hoisted(() => ({
  clients: [] as any[],
  pools: [] as any[],
  connect: async (): Promise<void> => undefined,
}));

vi.mock('pg', async () => {
  const { EventEmitter } = await import('node:events');
  class Client extends EventEmitter {
    readonly sent: string[] = [];
    alive = true;
    ended = false;
    constructor(readonly options: Record<string, unknown>) { super(); driver.clients.push(this); }
    async connect(): Promise<void> { await driver.connect(); }
    async end(): Promise<void> { this.ended = true; }
    async query(sql: string): Promise<unknown> {
      if (!this.alive) throw new Error('Client has encountered a connection error and is not queryable');
      this.sent.push(sql);
      return { rows: [], fields: [] };
    }
    drop(): void {
      this.alive = false;
      this.emit('error', new Error('Connection terminated unexpectedly'));
    }
  }
  class Pool extends EventEmitter {
    constructor() { super(); driver.pools.push(this); }
    async connect(): Promise<unknown> {
      const client = Object.assign(new Client({}), { release: () => undefined });
      this.emit('connect', client);
      return client;
    }
    async end(): Promise<void> {}
  }
  return { Client, Pool };
});

const sentUser = (client: any): string[] => client.sent.filter((sql: string) => sql.startsWith('INSERT') || /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(sql));

beforeEach(() => {
  driver.clients.length = 0;
  driver.pools.length = 0;
  driver.connect = async () => undefined;
});

describe('PostgreSQL connection loss', () => {
  it('survives a dropped single connection and reconnects once, closing the old client', async () => {
    const db = new PG<any>({});
    await db.start();
    expect(() => driver.clients[0].drop()).not.toThrow();
    expect(db.isStarted).toBe(true);
    await Promise.all([db.query('INSERT 1'), db.query('INSERT 2')]);
    expect(driver.clients).toHaveLength(2);
    expect(driver.clients[0].ended).toBe(true);
    expect(sentUser(driver.clients[1])).toEqual(['INSERT 1', 'INSERT 2']);
    await db.stop();
    expect(driver.clients[1].ended).toBe(true);
  });

  it('rejects queries while the server is away and recovers with a later one', async () => {
    const db = new PG<any>({});
    await db.start();
    driver.clients[0].drop();
    driver.connect = async () => { throw new Error('ECONNREFUSED'); };
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
    try {
      // Queued queries share the failed attempt.
      const queued = await Promise.allSettled([db.query('INSERT 1'), db.query('INSERT 2'), db.query('INSERT 3')]);
      expect(queued.map(result => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
      expect(String((queued[2] as PromiseRejectedResult).reason)).toMatch(/ECONNREFUSED/u);
      expect(driver.clients).toHaveLength(2);
      driver.connect = async () => undefined;
      now.mockReturnValue(1_001_000);
      await db.query('INSERT 4');
      expect(sentUser(driver.clients.at(-1))).toEqual(['INSERT 4']);
      await db.stop();
    } finally {
      now.mockRestore();
    }
  });

  it('does not install a client dropped while its handshake completed', async () => {
    const db = new PG<any>({});
    await db.start();
    driver.clients[0].drop();
    driver.connect = async () => { driver.clients.at(-1).drop(); };
    await expect(db.query('INSERT 1')).rejects.toThrow(/重新连接失败.*terminated unexpectedly/u);
    expect(driver.clients[1].ended).toBe(true);
    await db.stop();
  });

  it('never continues a transaction on the replacement connection', async () => {
    const db = new PG<any>({});
    await db.start();
    await expect(db.transaction(async trx => {
      await trx.query('INSERT 1');
      driver.clients[0].drop();
      await trx.query('INSERT 2').catch(() => undefined);
      await trx.query('INSERT 3').catch(() => undefined);
    })).rejects.toThrow(/not queryable/u);
    await db.query('INSERT 4');
    expect(sentUser(driver.clients[0])).toEqual(['BEGIN', 'INSERT 1']);
    expect(sentUser(driver.clients[1])).toEqual(['INSERT 4']);
    await db.stop();
  });

  it('closes a connection that finishes reconnecting after the database stopped', async () => {
    const db = new PG<any>({});
    await db.start();
    driver.clients[0].drop();
    let finish!: () => void;
    driver.connect = () => new Promise<void>(resolve => { finish = resolve; });
    const pending = expect(db.query('INSERT 1')).rejects.toThrow('PostgreSQL 连接已关闭');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await db.stop();
    finish();
    await pending;
    expect(driver.clients[1].ended).toBe(true);
    expect(db.isStarted).toBe(false);
  });

  it('survives pool errors on idle clients and on clients in use', async () => {
    const db = new PG<any>({ pool: {} });
    await db.dialect.connect();
    expect(() => driver.pools[0].emit('error', new Error('terminating connection'))).not.toThrow();
    await expect(db.transaction(async trx => {
      driver.clients.at(-1).drop();
      await trx.query('INSERT 1');
    })).rejects.toThrow(/not queryable/u);
    await db.stop();
  });
});

import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabaseHost,
  installDatabaseHost,
  migrateLegacyPluginTables,
  resolveDatabaseConfig,
} from '@zhin.js/core/runtime';
import { dispatchRuntimeConsoleRpc, pickRpcReply } from '@zhin.js/http';
import {
  childPluginId,
  GenerationHandoffStack,
  legacyPluginTableName,
  PluginDatabaseHost,
  Scope,
  rootPluginId,
} from '@zhin.js/kernel';
import { Registry } from '@zhin.js/database';

describe('DatabaseHost', () => {
  it('applies only explicitly declared additive columns before exposing models, preserving old data across restarts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zhin-additive-columns-'));
    const config = { dialect: 'sqlite' as const, filename: join(directory, 'test.sqlite') };
    let host = createDatabaseHost(config);
    const original = { id: { type: 'integer', primary: true }, text: { type: 'text' } };
    const updated = { ...original, locale: { type: 'text', length: 16, nullable: true } };
    try {
      host.define('tasks', original);
      await host.start();
      await host.models.get('tasks')!.insert({ id: 1, text: 'preserved' });
      await host.stop();
      for (let run = 0; run < 2; run++) {
        host = createDatabaseHost(config);
        host.define('tasks', updated, { addColumns: ['locale'] });
        expect(host.models.get('tasks')).toBeUndefined();
        await host.start();
        host.define('tasks', updated, { addColumns: ['locale'] });
        expect(await host.models.get('tasks')!.select('id', 'text', 'locale')).toEqual([{ id: 1, text: 'preserved', locale: null }]);
        await host.stop();
      }
    } finally { await host.stop(); await rm(directory, { recursive: true, force: true }); }
  });

  it('rejects undeclared, destructive or unfillable additions before touching the database', () => {
    const host = createDatabaseHost({ dialect: 'sqlite', filename: ':memory:' });
    expect(() => host.define('tasks', {}, { addColumns: ['missing'] })).toThrow('must be declared');
    expect(() => host.define('tasks', { id: { type: 'integer', primary: true, default: 1 } }, { addColumns: ['id'] })).toThrow('primary key');
    expect(() => host.define('tasks', { required: { type: 'text', nullable: false } }, { addColumns: ['required'] })).toThrow('nullable or defaulted');
    expect(host.tables()).toEqual([]);
  });
  it.each([
    ['memory', {}, 'Memory'],
    ['mysql', { host: 'localhost', port: 3306, user: 'zhin', database: 'zhin_test', pool: { max: 2 } }, 'MySQL'],
    ['pg', { host: 'localhost', port: 5432, application_name: 'host-contract', statement_timeout: 123 }, 'PG'],
    ['mongodb', { url: 'mongodb://localhost', dbName: 'zhin_test', appName: 'host-contract' }, 'MongoDB'],
    ['redis', { socket: { host: 'localhost', port: 6379 }, disableOfflineQueue: true }, 'Redis'],
    ['sqlite', { filename: ':memory:' }, 'Sqlite'],
  ] as const)('passes only original connection options to the real %s factory', (dialect, connection, constructorName) => {
    const factory = vi.spyOn(Registry, 'create');
    try {
      const host = createDatabaseHost({ dialect, ...connection });
      expect(factory).toHaveBeenCalledExactlyOnceWith(dialect, connection);
      expect(host.db.constructor.name).toBe(constructorName);
      expect(host.db).not.toBeInstanceOf(Promise);
      expect(factory.mock.results[0]?.value.isStarted).toBe(false);
    } finally {
      factory.mockRestore();
    }
  });
  it('rejects an empty PostgreSQL port before the driver receives NaN', async () => {
    await expect(resolveDatabaseConfig('/tmp/project', {
      database: {
        dialect: 'pg',
        host: 'localhost',
        port: '',
        user: 'postgres',
        password: '',
        database: 'zhin_bot',
      },
    })).rejects.toThrow(/database\.port.*DB_PORT.*zhin setup --database/);
  });

  it('normalizes database ports expanded from dotenv strings', async () => {
    await expect(resolveDatabaseConfig('/tmp/project', {
      database: {
        dialect: 'pg',
        host: 'localhost',
        port: '5432',
        user: 'postgres',
        password: '',
        database: 'zhin_bot',
      },
    })).resolves.toMatchObject({ port: 5432 });
  });

  it('applies the SQLite filename default before constructing the driver', async () => {
    await expect(resolveDatabaseConfig('/tmp/project', {
      database: { dialect: 'sqlite' },
    })).resolves.toMatchObject({ dialect: 'sqlite', filename: './data/bot.db' });
  });

  it('rejects non-MongoDB URL schemes before constructing the driver', async () => {
    await expect(resolveDatabaseConfig('/tmp/project', {
      database: { dialect: 'mongodb', url: 'https://localhost:27017', dbName: 'zhin' },
    })).rejects.toThrow(/mongodb:\/\/.*mongodb\+srv:\/\//);
  });

  it('tracks defined table names via tables()', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-host-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 't.sqlite') });
    expect(host.tables()).toEqual([]);
    host.define('alpha', { id: { type: 'integer' } });
    host.define('beta', { id: { type: 'integer' } });
    expect(host.tables()).toEqual(['alpha', 'beta']);
    await rm(dir, { recursive: true, force: true });
  });

  it('defines tables, starts sqlite, and persists rows', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-host-'));
    const filename = join(dir, 'test.sqlite');
    const host = createDatabaseHost({ dialect: 'sqlite', filename });
    host.define('smoke', {
      name: { type: 'text', nullable: false },
      value: { type: 'text', default: '' },
    });
    expect(host.started).toBe(false);
    await host.start();
    expect(host.started).toBe(true);
    const model = host.models.get('smoke');
    expect(model).toBeDefined();
    await model!.insert({ name: 'a', value: '1' });
    const rows = await model!.select().where({ name: 'a' });
    expect(rows).toEqual([expect.objectContaining({ name: 'a', value: '1' })]);
    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('select("*") 抛可读错误（引导显式列名或 count()）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-host-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'star.sqlite') });
    host.define('t', { id: { type: 'integer' } });
    await host.start();
    const model = host.models.get('t')!;
    expect(() => (model.select as (...args: string[]) => unknown)('*')).toThrow(
      /select\(\) requires explicit column names/,
    );
    // 显式列名不受影响
    await model.insert({ id: 1 });
    const rows = await model.select('id').where({ id: 1 });
    expect(rows).toHaveLength(1);
    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('count aggregates on the DB side and supports where filters', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-count-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'count.sqlite') });
    host.define('logs', {
      level: { type: 'text', nullable: false },
      message: { type: 'text', default: '' },
    });
    await host.start();
    const model = host.models.get('logs')!;
    expect(typeof model.count).toBe('function');
    await model.insert({ level: 'info', message: 'a' });
    await model.insert({ level: 'error', message: 'b' });
    await model.insert({ level: 'error', message: 'c' });
    expect(await model.count!()).toBe(3);
    expect(await model.count!({ level: 'error' })).toBe(2);
    expect(await model.count!({ level: 'warn' })).toBe(0);
    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('provides the complete Console CRUD administration port', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-console-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'console.sqlite') });
    host.define('notes', {
      name: { type: 'text', nullable: false },
      body: { type: 'text', default: '' },
    });
    await host.start();
    const database = host.console!;

    expect(database.info()).toMatchObject({
      dialect: 'sqlite',
      type: 'related',
      tables: ['notes'],
      connected: true,
    });
    expect(database.tables()).toEqual([{
      name: 'notes',
      columns: expect.objectContaining({ name: expect.any(Object) }),
    }]);

    const rpc = async (message: Record<string, unknown>) => {
      const payloads = await dispatchRuntimeConsoleRpc(message, {
        authScope: 'full',
        listPages: async () => [],
        database,
      });
      return pickRpcReply(message, payloads);
    };

    expect(await rpc({ type: 'db:insert', requestId: 1, table: 'notes', row: { name: 'a', body: 'one' } }))
      .toMatchObject({ data: { success: true } });
    expect(await rpc({ type: 'db:insert', requestId: 2, table: 'notes', row: { name: 'b', body: 'two' } }))
      .toMatchObject({ data: { success: true } });

    const selected = await rpc({ type: 'db:select', requestId: 3, table: 'notes', page: 1, pageSize: 1 });
    expect(selected?.data).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect((selected?.data as { rows: unknown[] }).rows).toHaveLength(1);

    expect(await rpc({
      type: 'db:update',
      requestId: 4,
      table: 'notes',
      row: { body: 'updated' },
      where: { name: 'a' },
    })).toMatchObject({ data: { success: true } });
    expect(await database.select('notes', 1, 10, { name: 'a' })).toMatchObject({
      rows: [expect.objectContaining({ body: 'updated' })],
    });

    expect(await rpc({ type: 'db:delete', requestId: 5, table: 'notes', where: { name: 'b' } }))
      .toMatchObject({ data: { success: true } });
    expect(await database.select('notes', 1, 10)).toMatchObject({ total: 1 });

    expect(await rpc({ type: 'db:drop-table', requestId: 6, table: 'notes' }))
      .toMatchObject({ data: { success: true } });
    expect(database.tables()).toEqual([]);

    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('define is idempotent across generations and rejects conflicting definitions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-idem-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'idem.sqlite') });
    host.define('alpha', { id: { type: 'integer' } });
    // 同名同定义：幂等跳过（reload 后新世代会重复 define）
    expect(() => host.define('alpha', { id: { type: 'integer' } })).not.toThrow();
    expect(host.tables()).toEqual(['alpha']);
    // 同名不同定义：报错
    expect(() => host.define('alpha', { id: { type: 'text' } })).toThrow(/different definition/);
    await host.start();
    // started 后同名同定义仍幂等；新表仍拒绝
    expect(() => host.define('alpha', { id: { type: 'integer' } })).not.toThrow();
    expect(() => host.define('beta', { id: { type: 'integer' } })).toThrow(/already started/);
    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the shared host running across generation handoff, rollback and disposal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-db-reload-'));
    const host = createDatabaseHost({ dialect: 'sqlite', filename: join(dir, 'reload.sqlite') });
    const installer = installDatabaseHost(host);
    const runGeneration = () => {
      const scope = new Scope(rootPluginId());
      const handoffs = new GenerationHandoffStack();
      installer({
        resources: scope,
        lifecycle: scope.disposers,
        handoff: handoffs,
        config: undefined as never,
      });
      return { scope, handoff: handoffs.seal()! };
    };

    // 世代 1：定义表并激活
    host.define('smoke', { name: { type: 'text' } });
    const gen1 = runGeneration();
    await gen1.handoff.activateNext(new AbortController().signal);
    expect(host.started).toBe(true);

    // 世代 2（reload）：同名表幂等 define，激活
    host.define('smoke', { name: { type: 'text' } });
    const gen2 = runGeneration();
    await gen2.handoff.activateNext(new AbortController().signal);

    // 旧世代 dispose + 新世代回滚都不能停掉共享 Host
    await gen1.scope.disposers.dispose();
    await gen2.handoff.deactivateNext();
    expect(host.started).toBe(true);

    // reload 后 models.get 仍可用
    const model = host.models.get('smoke');
    expect(model).toBeDefined();
    await model!.insert({ name: 'x' });
    expect(await model!.select().where({ name: 'x' })).toHaveLength(1);

    await host.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('idempotently migrates legacy __zhin_plugin__ tables on an in-memory SQLite DB', async () => {
    const db = Registry.create('sqlite', { filename: ':memory:' });
    await db.start();
    try {
      const legacyRss = '__zhin_plugin__4_root_3_rss___rss_subscriptions';
      await db.query(`CREATE TABLE "${legacyRss}" ("id" INTEGER PRIMARY KEY, "url" TEXT NOT NULL)`);
      await db.query(`INSERT INTO "${legacyRss}" ("id", "url") VALUES (1, 'https://example.com/feed.xml'), (2, 'https://zhin.js.org/rss.xml')`);
      // System table must stay untouched
      await db.query('CREATE TABLE "agent_schedule_jobs" ("id" TEXT PRIMARY KEY)');

      const first = await migrateLegacyPluginTables(
        'sqlite',
        (sql, params) => db.query(sql, params),
        [{ legacyName: legacyRss, cleanName: 'rss_subscriptions' }],
      );
      expect(first).toEqual([{ legacyName: legacyRss, cleanName: 'rss_subscriptions' }]);

      const rows = await db.query('SELECT id, url FROM "rss_subscriptions" ORDER BY id') as Array<{ id: number; url: string }>;
      expect(rows).toEqual([
        { id: 1, url: 'https://example.com/feed.xml' },
        { id: 2, url: 'https://zhin.js.org/rss.xml' },
      ]);
      const tables = (await db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name") as Array<{ name: string }>)
        .map((r) => r.name);
      expect(tables).toContain('rss_subscriptions');
      expect(tables).toContain('agent_schedule_jobs');
      expect(tables).not.toContain(legacyRss);

      // Re-running is a safe no-op
      const second = await migrateLegacyPluginTables(
        'sqlite',
        (sql, params) => db.query(sql, params),
        [{ legacyName: legacyRss, cleanName: 'rss_subscriptions' }],
      );
      expect(second).toEqual([]);
    } finally {
      await db.stop();
    }
  });

  it('accepts a legacy table another instance renamed meanwhile, but reports any other failure', async () => {
    const entry = { legacyName: '__zhin_plugin__old', cleanName: 'subscriptions' };
    const failure = new Error('relation "__zhin_plugin__old" does not exist');
    const run = (after: readonly string[]) => {
      let renamed = false;
      return migrateLegacyPluginTables('pg', async (sql) => {
        if (!sql.startsWith('ALTER TABLE')) return (renamed ? after : [entry.legacyName]).map(name => ({ name }));
        renamed = true;
        throw failure;
      }, [entry]);
    };
    await expect(run([entry.cleanName])).resolves.toEqual([]);
    await expect(run([entry.legacyName])).rejects.toBe(failure);
    await expect(run([])).rejects.toBe(failure);
  });

  it('automatically migrates legacy plugin tables on DatabaseHost startup and preserves rows across restarts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zhin-legacy-table-migration-'));
    const filename = join(dir, 'bot.sqlite');
    const rssOwner = childPluginId(rootPluginId(), 'rss');
    const groupSuiteOwner = childPluginId(rootPluginId(), 'group-suite');
    const legacyRss = legacyPluginTableName(rssOwner, 'rss_subscriptions');
    const legacyCheckins = legacyPluginTableName(groupSuiteOwner, 'checkins');

    // Step 1: pre-create legacy tables with rows in SQLite
    const seed = Registry.create('sqlite', { filename });
    await seed.start();
    try {
      await seed.query(`CREATE TABLE "${legacyRss}" ("id" INTEGER PRIMARY KEY, "url" TEXT NOT NULL)`);
      await seed.query(`INSERT INTO "${legacyRss}" ("id", "url") VALUES (1, 'https://example.com/a.xml'), (2, 'https://example.com/b.xml')`);
      await seed.query(`CREATE TABLE "${legacyCheckins}" ("id" INTEGER PRIMARY KEY, "user_id" TEXT NOT NULL)`);
      await seed.query(`INSERT INTO "${legacyCheckins}" ("id", "user_id") VALUES (10, 'u-42')`);
    } finally {
      await seed.stop();
    }

    // Step 2: boot createDatabaseHost + PluginDatabaseHost twice to verify migration + idempotency
    for (let run = 0; run < 2; run++) {
      const host = createDatabaseHost({ dialect: 'sqlite', filename });
      const rssDb = new PluginDatabaseHost(rssOwner, host);
      const groupSuiteDb = new PluginDatabaseHost(groupSuiteOwner, host);
      rssDb.define('rss_subscriptions', { id: { type: 'integer', primary: true }, url: { type: 'text', nullable: false } });
      groupSuiteDb.define('checkins', { id: { type: 'integer', primary: true }, user_id: { type: 'text', nullable: false } });
      try {
        await host.start();
        expect(host.tables()).toEqual(['rss_subscriptions', 'group_suite__checkins']);
        expect(rssDb.tables()).toEqual(['rss_subscriptions']);
        expect(groupSuiteDb.tables()).toEqual(['checkins']);
        expect(await rssDb.models.get('rss_subscriptions')!.select('id', 'url')).toEqual([
          { id: 1, url: 'https://example.com/a.xml' },
          { id: 2, url: 'https://example.com/b.xml' },
        ]);
        expect(await groupSuiteDb.models.get('checkins')!.select('id', 'user_id')).toEqual([
          { id: 10, user_id: 'u-42' },
        ]);
      } finally {
        await host.stop();
      }
    }

    await rm(dir, { recursive: true, force: true });
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  childPluginId,
  formatPluginScheduleId,
  formatPluginTableName,
  legacyPluginTableName,
  parseLegacyPluginResourceName,
  PluginDatabaseHost,
  PluginScheduleHost,
  PluginOutboundHost,
  PluginStateStore,
  qualifyPluginResourceName,
  qualifyPluginScheduleId,
  rootPluginId,
  type DatabaseHost,
  type DatabaseHostModel,
  type PluginId,
  type ScheduleHost,
  type PersistentStatePort,
} from '../src/index.js';

describe('owner-scoped host facades', () => {
  it('hides process ports and keeps authority private even if public owner is shadowed', async () => {
    const owner = childPluginId(rootPluginId(), 'alpha');
    const other = childPluginId(rootPluginId(), 'beta');
    const port: PersistentStatePort = {
      read: vi.fn().mockResolvedValue(undefined),
      compareExchange: vi.fn().mockResolvedValue(true),
    };
    const database: DatabaseHost = {
      state: port, dialect: 'sqlite', started: true,
      define: vi.fn(), tables: () => [], models: { get: vi.fn() },
      getRawDatabase: () => undefined, start: async () => undefined, stop: async () => undefined,
    };
    const outbound = { send: vi.fn().mockResolvedValue(null), sendTarget: vi.fn().mockResolvedValue('message') };
    const schedule: ScheduleHost = { register: vi.fn().mockReturnValue(() => undefined), list: () => [] };
    const state = new PluginStateStore(owner, port);
    const db = new PluginDatabaseHost(owner, database);
    const sender = new PluginOutboundHost(owner, outbound);
    const scheduler = new PluginScheduleHost(owner, schedule);
    for (const facade of [state, db, sender, scheduler]) {
      expect(facade.owner).toBe(owner);
      expect(Reflect.set(facade, 'owner', other)).toBe(false);
      for (const field of ['host', 'port', 'scope', 'admission']) {
        expect(Reflect.get(facade, field)).toBeUndefined();
        expect(Reflect.ownKeys(facade)).not.toContain(field);
      }
      // A reflective public shadow must not change the private authority used by operations.
      Object.defineProperty(facade, 'owner', { value: other });
    }
    const target = { endpoint: { adapter: 'root/icqq', id: 'endpoint' }, kind: 'group' as const, id: 'room' };
    await state.forUser(target.endpoint, 'alice').set('preference', true);
    await db.state.forConversation(target).set('target', target);
    db.define('sessions', {});
    await sender.sendTarget?.(target, 'hello');
    scheduler.register({ id: 'cleanup', cron: '0 0 * * * *', execute: () => undefined });
    expect(port.compareExchange).toHaveBeenNthCalledWith(1, owner,
      { kind: 'user', endpoint: target.endpoint, senderId: 'alice' }, 'preference', undefined, true, null);
    expect(port.compareExchange).toHaveBeenNthCalledWith(2, owner,
      { kind: 'conversation', target }, 'target', undefined, target, null);
    expect(database.define).toHaveBeenCalledWith(qualifyPluginResourceName(owner, 'sessions'), {});
    expect(outbound.sendTarget).toHaveBeenCalledWith(target, 'hello', owner);
    expect(schedule.register).toHaveBeenCalledWith(expect.objectContaining({
      owner, id: qualifyPluginScheduleId(owner, 'cleanup'),
    }));
  });

  it('keeps every plugin database namespace private, including the root plugin', () => {
    const defined: string[] = [];
    const models = new Map<string, DatabaseHostModel>();
    const host = {
      dialect: 'memory',
      started: false,
      define: (name: string) => { defined.push(name); },
      tables: () => [...defined],
      models: { get: (name: string) => models.get(name) },
      getRawDatabase: () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    } satisfies DatabaseHost;
    const root = new PluginDatabaseHost(rootPluginId(), host);
    const alpha = new PluginDatabaseHost(childPluginId(rootPluginId(), 'alpha'), host);
    const beta = new PluginDatabaseHost(childPluginId(rootPluginId(), 'beta'), host);

    root.define('sessions', {});
    alpha.define('sessions', {});
    beta.define('sessions', {});

    expect(defined).toEqual([
      'sessions',
      'alpha__sessions',
      'beta__sessions',
    ]);
    expect(root.tables()).toEqual(['sessions']);
    expect(alpha.tables()).toEqual(['sessions']);
    expect(beta.tables()).toEqual(['sessions']);
  });

  it('does not let a parent namespace match a descendant owner', () => {
    const root = rootPluginId();
    const games = childPluginId(root, 'games');
    const daily = childPluginId(games, 'daily');
    const host = {
      dialect: 'memory',
      started: false,
      define: () => undefined,
      tables: () => [
        qualifyPluginResourceName(games, 'sessions'),
        qualifyPluginResourceName(daily, 'sessions'),
      ],
      models: { get: () => undefined },
      getRawDatabase: () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    } satisfies DatabaseHost;

    expect(new PluginDatabaseHost(games, host).tables()).toEqual(['sessions']);
  });

  it('isolates schedule ids and only lists jobs owned by the calling plugin', () => {
    const jobs = new Map<string, { readonly id: string; readonly cron: string }>();
    const host = {
      register(job) {
        jobs.set(job.id, job);
        return () => { jobs.delete(job.id); };
      },
      list: () => [...jobs.values()],
    } satisfies ScheduleHost;
    const alpha = new PluginScheduleHost(childPluginId(rootPluginId(), 'alpha'), host);
    const beta = new PluginScheduleHost(childPluginId(rootPluginId(), 'beta'), host);

    const disposeAlpha = alpha.register({ id: 'cleanup', cron: '0 0 * * * *', execute: vi.fn() });
    beta.register({ id: 'cleanup', cron: '0 30 * * * *', execute: vi.fn() });

    expect([...jobs.keys()]).toEqual([
      'alpha:cleanup',
      'beta:cleanup',
    ]);
    expect(alpha.list()).toEqual([{ id: 'cleanup', cron: '0 0 * * * *' }]);
    expect(beta.list()).toEqual([{ id: 'cleanup', cron: '0 30 * * * *' }]);

    disposeAlpha();
    expect(beta.list()).toEqual([{ id: 'cleanup', cron: '0 30 * * * *' }]);
  });

});

describe('text with a NUL character', () => {
  it('is reported once per column, without the value', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation(line => { lines.push(String(line)); });
    const model = { select: vi.fn(), insert: vi.fn(async () => undefined), delete: vi.fn(), update: () => ({ where: async () => undefined }) };
    const host = { dialect: 'sqlite', started: true, define: vi.fn(), tables: () => [], models: { get: () => model } };
    try {
      const scores = new PluginDatabaseHost(rootPluginId(), host as never).models.get('scores')!;
      await scores.insert({ id: 'plain', n: 1 });
      expect(lines.join('')).not.toContain('NUL');
      await scores.insert({ id: 'onebot11\0secret' });
      await scores.insert({ id: 'onebot11\0secret' });
      await scores.update({ id: 'onebot11\0secret' }).where({});
      const said = lines.filter(line => line.includes('NUL'));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain('scores.id');
      expect(said[0]).toContain('encodeStorageIdentity');
      expect(said[0]).not.toContain('secret');
      expect(model.insert).toHaveBeenCalledTimes(3);
    } finally { spy.mockRestore(); }
  });
});

describe('formatPluginTableName & legacy helpers', () => {
  it('formats clean table names with prefix deduping, nested owners, root passthrough, and 63-char cap', () => {
    const root = rootPluginId();
    const rss = childPluginId(root, 'rss');
    const github = childPluginId(root, 'github');
    const groupSuite = childPluginId(root, 'group-suite');
    const nested = childPluginId(childPluginId(root, 'foo'), 'bar');
    const appRss = 'app/rss' as PluginId;

    // Prefix deduping
    expect(formatPluginTableName(rss, 'rss_subscriptions')).toBe('rss_subscriptions');
    expect(formatPluginTableName(github, 'github_subscriptions')).toBe('github_subscriptions');
    expect(formatPluginTableName(appRss, 'rss_subscriptions')).toBe('rss_subscriptions');
    expect(formatPluginTableName(groupSuite, 'group_suite_stats')).toBe('group_suite_stats');

    // Non-prefixed logical names use ownerSlug__logicalName
    expect(formatPluginTableName(groupSuite, 'checkins')).toBe('group_suite__checkins');
    expect(formatPluginTableName(nested, 'items')).toBe('foo__bar__items');

    // Root owner uses logicalName directly
    expect(formatPluginTableName(root, 'sessions')).toBe('sessions');

    // 63-char cap with deterministic 8-char hash suffix
    const longOwner = childPluginId(root, 'very-long-plugin-namespace-name');
    const longTableA = formatPluginTableName(longOwner, 'a_very_long_logical_table_name_exceeding_identifier_limit_a');
    const longTableB = formatPluginTableName(longOwner, 'a_very_long_logical_table_name_exceeding_identifier_limit_b');
    expect(longTableA.length).toBeLessThanOrEqual(63);
    expect(longTableB.length).toBeLessThanOrEqual(63);
    expect(longTableA).toMatch(/_[0-9a-f]{8}$/);
    expect(longTableA).toBe(formatPluginTableName(longOwner, 'a_very_long_logical_table_name_exceeding_identifier_limit_a'));
    expect(longTableA).not.toBe(longTableB);
  });

  it('round-trips legacy __zhin_plugin__ resource names', () => {
    const cases: Array<[PluginId, string, string]> = [
      [rootPluginId(), 'sessions', '__zhin_plugin__4_root___sessions'],
      [childPluginId(rootPluginId(), 'rss'), 'rss_subscriptions', '__zhin_plugin__4_root_3_rss___rss_subscriptions'],
      [childPluginId(rootPluginId(), 'group-suite'), 'flush-stats', '__zhin_plugin__4_root_11_group-suite___flush-stats'],
      [childPluginId(childPluginId(rootPluginId(), 'foo'), 'bar'), 'items', '__zhin_plugin__4_root_3_foo_3_bar___items'],
    ];
    for (const [owner, logicalName, expectedLegacy] of cases) {
      expect(legacyPluginTableName(owner, logicalName)).toBe(expectedLegacy);
      expect(parseLegacyPluginResourceName(expectedLegacy)).toEqual({ owner, logicalName });
    }
    expect(parseLegacyPluginResourceName('rss_subscriptions')).toBeUndefined();
    expect(parseLegacyPluginResourceName('__zhin_plugin__invalid')).toBeUndefined();
  });

  it('formats clean plugin schedule IDs', () => {
    const root = rootPluginId();
    const groupSuite = childPluginId(root, 'group-suite');
    const nested = childPluginId(childPluginId(root, 'foo'), 'bar');
    expect(formatPluginScheduleId(root, 'cleanup')).toBe('cleanup');
    expect(formatPluginScheduleId(groupSuite, 'flush-stats')).toBe('group-suite:flush-stats');
    expect(formatPluginScheduleId(groupSuite, 'group-suite:flush-stats')).toBe('group-suite:flush-stats');
    expect(formatPluginScheduleId(nested, 'tick')).toBe('foo/bar:tick');
  });
});

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS } from '@zhin.js/console';
import { defineChatPrincipalTables } from '../../src/instance/chat-principals.js';
import { CHAT_ROLE_LOAD_RETRY_DELAYS_MS, ChatRoleService, ChatRoleStore, defineChatRoleTable, loadChatRoles, type ChatRoleStoreOptions } from '../../src/instance/chat-roles.js';
import { sqliteAvailable } from './sqlite-availability.js';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const qq = (userId: string) => ({ adapter: 'qq', userId });

/** A database whose `chat_roles` rows were written before the person model (no `principal_id`). */
async function setup(rows: readonly Readonly<Record<string, unknown>>[]) {
  const root = await mkdtemp(join(tmpdir(), 'zhin-chat-roles-load-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const filename = join(root, 'bot.db');
  const database = createDatabaseHost({ dialect: 'sqlite', filename });
  defineChatRoleTable(database);
  defineChatPrincipalTables(database);
  await database.start();
  cleanups.push(() => database.stop());
  for (const row of rows) {
    await database.models.get('chat_roles')!.insert({ level: 'global', scope_key: '', adapter: 'qq', principal_id: null, role: 'admin', granted_by: null, granted_at: 1, ...row });
  }
  const run = async (sql: string) => {
    const { DatabaseSync } = await import('node:sqlite');
    const connection = new DatabaseSync(filename);
    try { connection.exec(sql); } finally { connection.close(); }
  };
  const refuse = (operation: string, table: string, when = '1') =>
    run(`CREATE TRIGGER refuse BEFORE ${operation} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`);
  const recover = () => run('DROP TRIGGER refuse');
  const open = (options: ChatRoleStoreOptions = {}) => {
    const store = new ChatRoleStore({ database, ...options });
    return { store, roles: new ChatRoleService({ store }) };
  };
  const dump = async () => ({
    roles: await database.models.get('chat_roles')!.select('id', 'user_id', 'principal_id', 'role'),
    principals: await database.models.get('chat_principals')!.select('id'),
    identities: await database.models.get('chat_identities')!.select('id', 'principal_id'),
  });
  return { root, database, refuse, recover, open, dump };
}

describe.skipIf(!sqliteAvailable)('loading chat roles while the database fails', () => {
  it.each([
    ['INSERT', 'chat_principals'], ['INSERT', 'chat_identities'], ['UPDATE', 'chat_roles'],
  ])('a failed %s on %s is reported and changes nothing, instead of dropping the role', async (operation, table) => {
    const { refuse, recover, open, dump } = await setup([{ id: 'a', user_id: 'alice', role: 'trusted' }, { id: 'b', user_id: 'boss', role: 'owner' }]);
    const before = await dump();
    await refuse(operation, table, table === 'chat_principals' ? '(SELECT count(*) FROM chat_principals) = 1'
      : table === 'chat_identities' ? "NEW.user_id = 'boss'" : "OLD.user_id = 'boss'");
    const { store, roles } = open();
    await expect(store.load()).rejects.toThrow('disk trouble');
    expect(store.list()).toEqual([]);
    expect(await dump()).toEqual(before);
    await recover();
    await store.load();
    expect(roles.roleAt(qq('boss'), '')).toBe('owner');
    expect(roles.roleAt(qq('alice'), '')).toBe('trusted');
  });

  it('a duplicate row that cannot be deleted is reported, and the higher role stays after a retry', async () => {
    const { database, refuse, recover, open, dump } = await setup([{ id: 'b', user_id: 'boss', role: 'owner' }]);
    await open().store.load();
    const principal_id = (await dump()).roles[0]!.principal_id;
    await database.models.get('chat_roles')!.insert({ id: 'a', level: 'global', scope_key: '', adapter: 'qq', user_id: 'boss', principal_id, role: 'trusted', granted_by: null, granted_at: 2 });
    await refuse('DELETE', 'chat_roles');
    const before = await dump();
    const { store, roles } = open();
    await expect(store.load()).rejects.toThrow('disk trouble');
    expect(store.list()).toEqual([]);
    expect(await dump()).toEqual(before);
    await recover();
    await store.load();
    expect(roles.roleAt(qq('boss'), '')).toBe('owner');
    expect((await dump()).roles).toMatchObject([{ id: 'b', role: 'owner' }]);
  });

  it('a failed reload keeps the roles that are in effect', async () => {
    const { database, refuse, open } = await setup([{ id: 'b', user_id: 'boss', role: 'owner' }]);
    const { store, roles } = open();
    await store.load();
    await database.models.get('chat_roles')!.insert({ id: 'a', level: 'global', scope_key: '', adapter: 'qq', user_id: 'alice', principal_id: null, role: 'owner', granted_by: null, granted_at: 2 });
    await refuse('INSERT', 'chat_principals');
    await expect(store.load()).rejects.toThrow('disk trouble');
    expect(roles.roleAt(qq('boss'), '')).toBe('owner');
    expect(roles.roleAt(qq('alice'), '')).toBeUndefined();
  });

  it('startup retries a passing failure, says so, and exports the old rows once', async () => {
    const { root, refuse, recover, open } = await setup([{ id: 'b', user_id: 'boss', role: 'owner' }]);
    await refuse('UPDATE', 'chat_roles');
    const migrated: unknown[] = [];
    const { store, roles } = open({ projectRoot: root, onMigrated: result => { migrated.push(result); } });
    const warnings: string[] = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const loading = loadChatRoles(store, { warn: message => { warnings.push(message); } });
    await vi.waitFor(() => expect(warnings).toHaveLength(1));
    expect(warnings[0]).toContain('disk trouble');
    expect(migrated).toEqual([]);
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_LOAD_RETRY_DELAYS_MS[0]!);
    await vi.waitFor(() => expect(warnings).toHaveLength(2));
    await recover();
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_LOAD_RETRY_DELAYS_MS[1]!);
    await loading;
    expect(roles.roleAt(qq('boss'), '')).toBe('owner');
    expect(migrated).toEqual([{ migrated: 1, backup: expect.stringContaining('chat-roles-') }]);
    expect(await readdir(join(root, ...CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS))).toHaveLength(1);
  });

  it('startup gives up on a lasting failure with the reason', async () => {
    let attempts = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const loading = expect(loadChatRoles({ load: async () => { attempts += 1; throw new Error('disk trouble'); } })).rejects.toThrow(/聊天角色.*disk trouble/u);
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_LOAD_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    await loading;
    expect(attempts).toBe(CHAT_ROLE_LOAD_RETRY_DELAYS_MS.length + 1);
  });

  it('a stop while waiting for the next attempt ends the wait at once', async () => {
    const stop = new AbortController();
    let attempts = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await expect(loadChatRoles({ load: async () => { attempts += 1; throw new Error('disk trouble'); } },
      { signal: stop.signal, warn: () => { queueMicrotask(() => stop.abort(new Error('stopping'))); } })).rejects.toThrow('stopping');
    expect(attempts).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('malformed rows grant nothing, are reported, and do not stop the others', async () => {
    const { open, dump } = await setup([
      { id: 'bad-role', user_id: 'eve', role: 'root' },
      { id: 'bad-level', user_id: 'eve', level: 'galaxy', role: 'owner' },
      { id: 'bad-identity', user_id: '', role: 'owner' },
      { id: 'other-adapter', user_id: 'eve', level: 'adapter', scope_key: 'tg', role: 'owner' },
      { id: 'good', user_id: 'boss', role: 'owner' },
    ]);
    const malformed: unknown[] = [];
    const { store } = open({ onMalformed: ids => { malformed.push([...ids].sort()); } });
    await store.load();
    expect(store.list()).toMatchObject([{ userId: 'boss', role: 'owner', level: 'global' }]);
    expect(malformed).toEqual([['bad-identity', 'bad-level', 'bad-role', 'other-adapter']]);
    // No person is created for them either.
    expect((await dump()).principals).toHaveLength(1);
  });
});

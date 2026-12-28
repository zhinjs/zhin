import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { ChatPeople } from '../../src/instance/chat-people.js';
import { defineChatPrincipalTables } from '../../src/instance/chat-principals.js';
import { CHAT_ROLE_READ_BACK_DELAYS_MS, ChatRoleService, ChatRoleStore, defineChatRoleTable, type InstanceChatRoleService } from '../../src/instance/chat-roles.js';
import { sqliteAvailable } from './sqlite-availability.js';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const qq = (userId: string) => ({ adapter: 'qq', userId });
const tg = (userId: string) => ({ adapter: 'tg', userId });

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'zhin-chat-people-atomic-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const filename = join(root, 'bot.db');
  const database = createDatabaseHost({ dialect: 'sqlite', filename });
  defineChatRoleTable(database);
  defineChatPrincipalTables(database);
  await database.start();
  cleanups.push(() => database.stop());
  const store = new ChatRoleStore({ database });
  await store.load();
  const roles: InstanceChatRoleService = new ChatRoleService({ store });
  const audits: unknown[] = [];
  const changes: unknown[] = [];
  store.subscribe(change => { changes.push(change); });
  const people = new ChatPeople({ store, audit: () => entry => { audits.push(entry); } });
  const run = async (sql: string) => {
    const { DatabaseSync } = await import('node:sqlite');
    const connection = new DatabaseSync(filename);
    try { connection.exec(sql); } finally { connection.close(); }
  };
  /** Everything readers see, and what a restart would read back. */
  const state = (from: ChatRoleStore) => ({ people: from.principals.principals(), identities: from.principals.identities(), links: from.principals.links(),
    grants: [...from.list()].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))) });
  const stored = async () => {
    const reloaded = new ChatRoleStore({ database });
    await reloaded.load();
    return state(reloaded);
  };
  /** Runs `work` while the database refuses `operation` on `table`: it must fail and change nothing. */
  const failsWithoutChange = async (operation: 'INSERT' | 'UPDATE' | 'DELETE', table: string, work: () => Promise<unknown>) => {
    const before = state(store);
    expect(await stored()).toEqual(before);
    audits.length = 0;
    changes.length = 0;
    await run(`CREATE TRIGGER refuse BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`);
    await expect(work()).rejects.toThrow('disk trouble');
    await run('DROP TRIGGER refuse');
    expect(state(store)).toEqual(before);
    expect(await stored()).toEqual(before);
    expect(changes).toEqual([]);
    expect(audits).toEqual([]);
  };
  return { database, store, roles, people, state, stored, failsWithoutChange };
}

describe.skipIf(!sqliteAvailable)('people operations are all or nothing when the database fails halfway', () => {
  it('split: identity and role stay together, and a retry moves both', async () => {
    const { store, roles, people, state, stored, failsWithoutChange } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'trusted' });
    await store.grant({ level: 'adapter', key: 'qq', ...qq('alice'), role: 'admin' });
    await people.merge({ into: tg('alice-tg'), from: qq('alice'), actor: 'user:op' });
    const split = () => people.split({ identity: qq('alice'), actor: 'user:op' });
    await failsWithoutChange('UPDATE', 'chat_roles', split);
    // The global grant's dual-written identity is rewritten with delete + insert.
    await failsWithoutChange('INSERT', 'chat_roles', split);
    expect(roles.roleAt(qq('alice'), 'qq')).toBe('admin');
    expect((await split()).status).toBe('saved');
    expect(roles.roleAt(qq('alice'), 'qq')).toBe('admin');
    expect(roles.roleAt(qq('alice'), '')).toBeUndefined();
    expect(roles.roleAt(tg('alice-tg'), '')).toBe('trusted');
    expect(await stored()).toEqual(state(store));
  });

  it('merge: identities, roles and the Console link stay together, and a retry moves all of them', async () => {
    const { store, roles, people, state, stored, failsWithoutChange } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'trusted' });
    await store.grant({ level: 'global', key: '', ...tg('alice-tg'), role: 'admin' });
    await store.grant({ level: 'adapter', key: 'tg', ...tg('alice-tg'), role: 'owner' });
    await people.linkConsole({ principal: tg('alice-tg'), consoleUserId: 'u1', via: 'manual', actor: 'user:op' });
    const merge = () => people.merge({ into: qq('alice'), from: tg('alice-tg'), actor: 'user:op' });
    await failsWithoutChange('UPDATE', 'chat_roles', merge);
    await failsWithoutChange('DELETE', 'chat_roles', merge);
    await failsWithoutChange('INSERT', 'chat_principal_console_links', merge);
    await failsWithoutChange('DELETE', 'chat_principals', merge);
    expect(roles.roleAt(qq('alice'), '')).toBe('trusted');
    expect((await merge()).status).toBe('saved');
    expect(roles.roleAt(qq('alice'), '')).toBe('admin');
    expect(roles.roleAt(tg('alice-tg'), 'tg')).toBe('owner');
    expect(store.principals.linkOfConsoleUser('u1')?.principalId).toBe(roles.principalOf(qq('alice')).id);
    expect(await stored()).toEqual(state(store));
  });

  it('grant: changing a role through another identity of the person never drops the old role', async () => {
    const { store, people, failsWithoutChange } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'admin' });
    await people.merge({ into: qq('alice'), from: tg('alice-tg'), actor: 'user:op' });
    await failsWithoutChange('INSERT', 'chat_roles', () => store.grant({ level: 'global', key: '', ...tg('alice-tg'), role: 'owner' }));
    // A first grant leaves no person behind either.
    await failsWithoutChange('INSERT', 'chat_roles', () => store.grant({ level: 'global', key: '', ...qq('bob'), role: 'trusted' }));
  });

  it('linking, binding, simulated identities and imports leave nothing half-written', async () => {
    const { store, people, failsWithoutChange } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'admin' });
    const file = people.export();
    const links = 'chat_principal_console_links';
    await failsWithoutChange('INSERT', links, () => people.linkConsole({ principal: qq('new'), consoleUserId: 'u1', via: 'manual', actor: 'user:op' }));
    await failsWithoutChange('INSERT', links, () => people.bindByCode({ consoleUserId: 'u1', identity: qq('new'), canManageGlobal: false, codeHash: 'h' }));
    await failsWithoutChange('INSERT', 'chat_identities', () => people.ensureSimulatedIdentities({ consoleUserId: 'u1', aliases: ['sandbox'], canManageGlobal: false }));
    await failsWithoutChange('INSERT', 'chat_identities', () => people.importPersonalPrincipal({ consoleUserId: 'u1', identities: [qq('new')], actor: 'op' }));
    await store.revoke({ level: 'global', key: '', ...qq('alice') });
    await failsWithoutChange('INSERT', links, () => people.import({ ...file,
      consoleLinks: [{ principalId: file.principals[0]!.id, consoleUserId: 'u1', linkedAt: 1, linkedVia: 'manual' }] }, 'op'));
  });

  it('authorization reads only committed state while an operation is running', async () => {
    const { database, store, roles, people, state } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('boss'), role: 'owner' });
    await store.grant({ level: 'adapter', key: 'tg', ...tg('x'), role: 'trusted' });
    const before = state(store);
    // Network databases yield before COMMIT is answered: hold the operation there.
    const original = database.transaction!.bind(database);
    let reached!: () => void;
    let release!: (error?: Error) => void;
    const hold = () => {
      const atCommit = new Promise<void>(resolve => { reached = resolve; });
      const answer = new Promise<void>((resolve, reject) => { release = error => error ? reject(error) : resolve(); });
      database.transaction = work => original(async transaction => {
        const result = await work(transaction);
        reached();
        await answer;
        return result;
      });
      return atCommit;
    };
    const merge = () => people.merge({ into: qq('boss'), from: tg('x'), actor: 'user:op' });
    for (const work of [merge, () => store.grant({ level: 'global', key: '', ...tg('x'), role: 'owner' })]) {
      const atCommit = hold();
      const running = expect(work()).rejects.toThrow('commit refused');
      await atCommit;
      expect(roles.roleAt(tg('x'), 'tg')).toBe('trusted');
      expect(state(store)).toEqual(before);
      release(new Error('commit refused'));
      await running;
      expect(state(store)).toEqual(before);
    }
    const atCommit = hold();
    const running = merge();
    await atCommit;
    expect(roles.roleAt(tg('x'), 'tg')).toBe('trusted');
    release();
    await running;
    expect(roles.roleAt(tg('x'), 'tg')).toBe('owner');
  });

  it('a commit whose answer got lost: the view follows what the database stored, and a retry works', async () => {
    const { database, store, roles, state, stored } = await setup();
    const original = database.transaction!.bind(database);
    database.transaction = async work => { await original(work); throw new Error('connection lost'); };
    const grant = () => store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
    await expect(grant()).rejects.toThrow('connection lost');
    expect(state(store)).toEqual(await stored());
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
    database.transaction = original;
    expect(await grant()).toBe('unchanged');
  });

  it('a lost commit answer while the database stays unreachable: writes are refused, then the view catches up', async () => {
    const { database, store, roles, state, stored } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { transaction, models } = database as { transaction: NonNullable<typeof database.transaction>; models: typeof database.models };
    const get = models.get.bind(models);
    let down = false;
    models.get = name => {
      const model = get(name);
      return model && down ? { ...model, select: () => { throw new Error('unreachable'); } } as never : model;
    };
    database.transaction = async work => { await transaction.call(database, work); down = true; throw new Error('connection lost'); };
    // Taking the role away was stored, but nobody can tell yet.
    await expect(store.revoke({ level: 'global', key: '', ...qq('alice') })).rejects.toThrow('connection lost');
    database.transaction = transaction;
    await expect(store.grant({ level: 'global', key: '', ...qq('bob'), role: 'admin' })).rejects.toThrow('unreachable');
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[0]!);
    await store.load().catch(() => undefined);
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
    down = false;
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[1]!);
    await vi.waitFor(() => expect(roles.roleAt(qq('alice'), '')).toBeUndefined());
    expect(state(store)).toEqual(await stored());
    expect(await store.grant({ level: 'global', key: '', ...qq('bob'), role: 'admin' })).toBe('saved');
  });

  it('a commit applied after the first read-back is picked up by the next one', async () => {
    const { database, store, roles } = await setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const transaction = database.transaction!.bind(database);
    let late!: () => Promise<unknown>;
    database.transaction = async work => {
      // The client sees the connection die; the server commits the same statements afterwards.
      await transaction(async tx => { await work(tx); throw new Error('connection lost'); }).catch(() => undefined);
      late = async () => {
        const other = new ChatRoleStore({ database });
        database.transaction = transaction;
        await other.load();
        await other.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
      };
      throw new Error('connection lost');
    };
    await expect(store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' })).rejects.toThrow('connection lost');
    expect(roles.roleAt(qq('alice'), '')).toBeUndefined();
    await late();
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[0]!);
    await vi.waitFor(() => expect(roles.roleAt(qq('alice'), '')).toBe('owner'));
  });
});

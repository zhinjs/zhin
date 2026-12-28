import { AsyncResource } from 'node:async_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { ChatOwnerClaim } from '../../src/instance/chat-owner-claim.js';
import { ChatPeople } from '../../src/instance/chat-people.js';
import { defineChatPrincipalTables } from '../../src/instance/chat-principals.js';
import { CHAT_ROLE_READ_BACK_DELAYS_MS, ChatRoleService, ChatRoleStore, defineChatRoleTable, type InstanceChatRoleService } from '../../src/instance/chat-roles.js';
import { dispatchChatPrincipalsConsoleRpc } from '../../src/instance/console/chat-principals-rpc.js';
import { dispatchChatRolesConsoleRpc } from '../../src/instance/console/chat-roles-rpc.js';
import { executeRoleChat } from '../../src/instance/feature-self-service.js';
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
    database.transaction = async work => { database.transaction = original; await original(work); throw new Error('connection lost'); };
    const grant = () => store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
    await expect(grant()).rejects.toThrow('connection lost');
    expect(state(store)).toEqual(await stored());
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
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

  it('a commit landing in the middle of a read-back is seen whole, and the read-back writes nothing', async () => {
    const { database, store, roles, people, state, stored } = await setup();
    await store.grant({ level: 'adapter', key: 'qq', ...qq('alice'), role: 'admin' });
    await people.merge({ into: tg('alice-tg'), from: qq('alice'), actor: 'user:op' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const other = new ChatRoleStore({ database });
    await other.load();
    const transaction = database.transaction!.bind(database);
    const models = database.models as { get: typeof database.models.get };
    const get = models.get.bind(models);
    // Another connection's work: not part of the transaction it happens to be started from.
    const splitElsewhere = AsyncResource.bind(() => new ChatPeople({ store: other }).split({ identity: qq('alice'), actor: 'user:op' }));
    let late: Promise<unknown> | undefined;
    let calls = 0;
    database.transaction = async work => {
      calls += 1;
      if (calls === 1) { await transaction(async tx => { await work(tx); throw new Error('rolled back here'); }).catch(() => undefined); throw new Error('connection lost'); }
      return transaction(work);
    };
    // The split reaches the database between reading the identities and reading the roles.
    models.get = name => {
      if (name === 'chat_principal_console_links' && calls >= 2 && !late) late = splitElsewhere();
      return get(name);
    };
    await expect(people.split({ identity: qq('alice'), actor: 'user:op' })).rejects.toThrow('connection lost');
    await late;
    expect(late).toBeDefined();
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[0]!);
    await store.exclusive(async () => undefined);
    expect(roles.roleAt(qq('alice'), 'qq')).toBe('admin');
    expect(state(store)).toEqual(state(other));
    expect(await stored()).toEqual(state(other));
  });

  it('an older read-back does not settle a newer doubt', async () => {
    const { database, store, roles } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const transaction = database.transaction!.bind(database);
    const lose = (before?: Promise<void>) => {
      database.transaction = async work => {
        database.transaction = transaction;
        await transaction(async tx => { await work(tx); throw new Error('not yet'); }).catch(() => undefined);
        await before;
        throw new Error('connection lost');
      };
    };
    lose();
    await expect(store.grant({ level: 'global', key: '', ...qq('bob'), role: 'admin' })).rejects.toThrow('connection lost');
    // The second operation hangs at COMMIT while the first read-back comes due and queues behind it.
    let fail!: () => void;
    const original = database.transaction!;
    let reads = 0;
    const hanging = new Promise<void>(resolve => { fail = resolve; });
    database.transaction = async work => {
      reads += 1;
      if (reads === 1) return original(work);
      database.transaction = original;
      await original(async tx => { await work(tx); throw new Error('not yet'); }).catch(() => undefined);
      await hanging;
      throw new Error('connection lost');
    };
    const revoking = expect(store.revoke({ level: 'global', key: '', ...qq('alice') })).rejects.toThrow('connection lost');
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[0]!);
    fail();
    await revoking;
    await vi.advanceTimersByTimeAsync(0);
    // Now the server applies the revocation after all.
    const other = new ChatRoleStore({ database });
    await other.load();
    await other.revoke({ level: 'global', key: '', ...qq('alice') });
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
    await vi.advanceTimersByTimeAsync(CHAT_ROLE_READ_BACK_DELAYS_MS[0]!);
    await vi.waitFor(() => expect(roles.roleAt(qq('alice'), '')).toBeUndefined());
  });

  it('a claim or unlink whose answer got lost: the claim closes, the link is gone, subscribers are told', async () => {
    const { database, store, roles, people } = await setup();
    const changes: { kind: string }[] = [];
    store.subscribe(change => { changes.push(change); });
    const transaction = database.transaction!.bind(database);
    const loseOnce = () => { database.transaction = async work => { database.transaction = transaction; await transaction(work); throw new Error('connection lost'); }; };
    const claim = new ChatOwnerClaim({ roles, logger: { info: () => undefined, warn: () => undefined }, code: () => 'AAAA2222' });
    await claim.refresh();
    expect(claim.active).toBe(true);
    loseOnce();
    await expect(claim.attempt({ code: 'AAAA2222', identity: qq('alice'), kind: 'private', adapterKind: 'platform' } as never)).rejects.toThrow('connection lost');
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
    expect(claim.active).toBe(false);
    expect(changes).toMatchObject([{ kind: 'grant', role: 'owner' }]);
    await people.linkConsole({ principal: qq('alice'), consoleUserId: 'u1', via: 'manual', actor: 'user:op' });
    await store.load();
    loseOnce();
    await expect(people.unlinkConsole({ consoleUserId: 'u1', actor: 'user:op' })).rejects.toThrow('connection lost');
    expect(store.principals.linkOfConsoleUser('u1')).toBeUndefined();
    await claim.dispose();
  });

  it('a sighting never writes whose identity it is', async () => {
    const { database, store, people, stored } = await setup();
    await store.grant({ level: 'global', key: '', ...qq('alice'), role: 'owner' });
    await store.exclusive(() => store.principals.recordSighting(tg('x'), { at: 1 }));
    const other = new ChatRoleStore({ database });
    await other.load();
    await new ChatPeople({ store: other }).merge({ into: qq('alice'), from: tg('x'), actor: 'user:op' });
    people.observe({ identity: tg('x'), scopeKey: 'tg/bot/private:x' });
    await store.exclusive(async () => undefined);
    expect((await stored()).identities.find(identity => identity.userId === 'x')).toMatchObject({
      principalId: other.principalOf(qq('alice'))!.id, lastScopeKey: 'tg/bot/private:x' });
  });

  /** The next commit is stored but its answer is lost, and nothing can be read until `recover`. */
  function outage(database: Awaited<ReturnType<typeof setup>>['database']): () => void {
    const models = database.models as { get: typeof database.models.get };
    const get = models.get;
    const transaction = database.transaction!;
    database.transaction = async work => {
      database.transaction = transaction;
      await transaction.call(database, work);
      models.get = name => {
        const model = get.call(models, name);
        return model && { ...model, select: () => { throw new Error('unreachable'); } } as never;
      };
      throw new Error('connection lost');
    };
    return () => { models.get = get; };
  }

  it('permission decisions wait for the read-back: an owner grant in doubt cannot be removed without global rights', async () => {
    const { database, store, roles, people } = await setup();
    await store.grant({ level: 'adapter', key: 'qq', ...qq('manager'), role: 'admin' });
    const recover = outage(database);
    await expect(store.grant({ level: 'adapter', key: 'qq', ...qq('alice'), role: 'owner' })).rejects.toThrow('connection lost');
    recover();
    expect(roles.roleAt(qq('alice'), 'qq')).toBeUndefined();
    const authorize = ({ level }: { level: string }) => level !== 'global';
    const reply = await dispatchChatRolesConsoleRpc({ type: 'chat-roles.revoke', data: { level: 'adapter', key: 'qq', ...qq('alice') } }, { roles, authorize });
    expect(reply?.status).toBe(403);
    expect(roles.roleAt(qq('alice'), 'qq')).toBe('owner');

    const again = outage(database);
    await store.load();
    await expect(store.grant({ level: 'global', key: '', ...qq('bob'), role: 'owner' })).rejects.toThrow('connection lost');
    again();
    const merge = await dispatchChatPrincipalsConsoleRpc({ type: 'chat-principals.merge', data: { into: qq('manager'), from: qq('bob') } }, { people, authorize });
    expect(merge?.status).toBe(403);

    const third = outage(database);
    await store.load();
    await expect(store.grant({ level: 'adapter', key: 'qq', ...qq('carol'), role: 'owner' })).rejects.toThrow('connection lost');
    third();
    await executeRoleChat({ actor: { identity: qq('manager'), conversationKey: 'qq/bot/group:1', endpointKey: 'qq/bot', kind: 'group', context: { conversationKey: 'qq/bot/group:1' } },
      tokens: ['revoke', 'carol', 'owner', 'adapter'], locale: 'zh-CN' } as never, { roles, config: { enabled: true } } as never);
    expect(roles.roleAt(qq('carol'), 'qq')).toBe('owner');
  });

  it('a claim code seen by a group is burned even while the stored roles cannot be read', async () => {
    const { database, roles } = await setup();
    const codes = ['AAAA2222', 'BBBB3333', 'CCCC4444'];
    const claim = new ChatOwnerClaim({ roles, logger: { info: () => undefined, warn: () => undefined }, code: () => codes.shift()! });
    await claim.refresh();
    const recover = outage(database);
    const attempt = (code: string, userId: string, kind: 'private' | 'group' = 'private') =>
      claim.attempt({ code, identity: qq(userId), kind, adapterKind: 'platform' } as never);
    await expect(attempt('AAAA2222', 'alice')).rejects.toThrow('connection lost');
    expect(await attempt('BBBB3333', 'alice', 'group')).toBe('not-private');
    await expect(attempt('CCCC4444', 'eve')).rejects.toThrow('unreachable');
    recover();
    // The first claim was stored: nobody becomes a second owner.
    expect(await attempt('CCCC4444', 'eve')).toBe('inactive');
    expect(roles.roleAt(qq('alice'), '')).toBe('owner');
    expect(roles.roleAt(qq('eve'), '')).toBeUndefined();
    await claim.dispose();
  });

  it('a Console user removed while its link is in doubt loses the link', async () => {
    const { database, store, people } = await setup();
    const recover = outage(database);
    await expect(people.linkConsole({ principal: qq('alice'), consoleUserId: 'u1', via: 'manual', actor: 'user:op' })).rejects.toThrow('connection lost');
    recover();
    expect(await people.consoleUserRemoved('u1', 'deleted')).toBe('saved');
    expect(store.principals.linkOfConsoleUser('u1')).toBeUndefined();
  });

  it('a read-back migrates nothing', async () => {
    const { database, store } = await setup();
    const rows = () => database.models.get('chat_roles')!.select('id', 'principal_id').where({ user_id: 'legacy' });
    await database.models.get('chat_roles')!.insert({ id: 'legacy', level: 'global', scope_key: '', adapter: 'qq', user_id: 'legacy', principal_id: null, role: 'trusted', granted_by: null, granted_at: 1 });
    const recover = outage(database);
    await expect(store.grant({ level: 'global', key: '', ...qq('alice'), role: 'admin' })).rejects.toThrow('connection lost');
    recover();
    await store.settled();
    expect(await rows()).toEqual([{ id: 'legacy', principal_id: null }]);
  });
});

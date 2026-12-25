/** Blocked chat users: scopes, who may block whom, the inbound gate and the Console RPC. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Adapter, AdapterIndex, adapterFeatureId, createEndpointSpecification, defineAdapter, endpointEventGatewayToken, endpointSpec, type Endpoint } from '@zhin.js/adapter';
import { createDatabaseHost, ImRuntime, ingressRouteToken, roomMembershipToken, type IngressRoute } from '@zhin.js/core/runtime';
import { MemoryConversationEventStore } from '@zhin.js/im';
import {
  SnapshotStore, childPluginId, createCapabilitySlot, createSnapshotView, rootPluginId,
  type CapabilityId, type CapabilitySlot, type FeatureId, type SnapshotState,
} from '@zhin.js/kernel';
import { ChatBlockStorageUnavailableError, ChatBlockStore, defineChatBlockTable } from '../../src/instance/chat-blocks.js';
import { runBlockChat, runUnblockChat, type ChatBlockCommandInput } from '../../src/instance/chat-block-command.js';
import { ChatPeople } from '../../src/instance/chat-people.js';
import { ChatRoleService, ChatRoleStore, type InstanceChatRoleService } from '../../src/instance/chat-roles.js';
import { dispatchChatBlocksConsoleRpc } from '../../src/instance/console/chat-blocks-rpc.js';
import type { FeatureChatActor } from '../../src/instance/feature-self-service.js';
import { sqliteAvailable } from './sqlite-availability.js';

const GROUP = 'qq/bot/group:room';
const user = (userId: string, adapter = 'qq') => ({ adapter, userId });

async function setup() {
  const store = new ChatRoleStore();
  const roles: InstanceChatRoleService = new ChatRoleService({ store });
  await store.grant({ level: 'global', key: '', ...user('boss'), role: 'owner' });
  await store.grant({ level: 'conversation', key: GROUP, ...user('mod'), role: 'admin' });
  let now = 0;
  const blocks = new ChatBlockStore({ roles, now: () => (now += 1) });
  const audits: unknown[] = [];
  const actor = (userId: string, key = GROUP): FeatureChatActor => ({ identity: user(userId), conversationKey: key, endpointKey: 'qq/bot',
    kind: key.includes('/private:') ? 'private' : 'group', context: { conversationKey: key } });
  const input = (who: string, tokens: ChatBlockCommandInput['tokens'], key?: string): ChatBlockCommandInput =>
    ({ tokens, actor: actor(who, key), locale: 'zh-CN', command: '/拉黑', inverse: '/取消拉黑' });
  for (const known of ['troll', 'pest', 'a', 'b']) await store.principals.recordSighting(user(known), { at: 1, scopeKey: GROUP });
  const deps = { blocks, roles, audit: (entry: unknown) => { audits.push(entry); } };
  const text = (work: Promise<string>) => work.catch((error: Error) => error.message);
  return { store, roles, blocks, audits,
    block: (who: string, tokens: ChatBlockCommandInput['tokens'], key?: string) => text(runBlockChat(input(who, tokens, key), deps)),
    unblock: (who: string, tokens: ChatBlockCommandInput['tokens'], key?: string) => text(runUnblockChat(input(who, tokens, key), deps)) };
}

describe('拉黑 / 取消拉黑', () => {
  it('an owner blocks everywhere by default, a conversation admin only in the conversation', async () => {
    const { block, blocks } = await setup();
    expect(await block('boss', [{ user: 'troll' }])).toBe('已拉黑 troll（全局）。机器人不再处理其消息；发送「/取消拉黑 troll」可恢复。');
    expect(blocks.covers(user('troll'), 'qq/other/group:x')).toBe(true);
    expect(blocks.covers(user('troll', 'tg'), 'tg/bot/group:x')).toBe(false);
    expect(await block('mod', ['pest'])).toContain('（会话）');
    expect(blocks.covers(user('pest'), GROUP)).toBe(true);
    expect(blocks.covers(user('pest'), 'qq/bot/group:other')).toBe(false);
    expect(await block('mod', ['pest', '全局'])).toContain('需要该范围');
    expect(await block('mod', ['pest'])).toBe('pest 已经在黑名单里（会话）。');
  });

  it('reads mention markup, and refuses text that names nobody instead of claiming a block', async () => {
    const { block, unblock, blocks, store } = await setup();
    for (const [token, id] of [['<@U1>', 'U1'], ['<@!2>', '2'], ['<@U3|bob>', 'U3'], ['(met)4(met)', '4'], ['@me:matrix.org', '@me:matrix.org']] as const) {
      expect(await block('boss', [token])).toContain(`已拉黑 ${id}（`);
      expect(blocks.covers(user(id), GROUP)).toBe(true);
    }
    const count = blocks.list().length;
    for (const token of ['@troll', '＠troll', '<@&77>', '<@>', 'all', '全局', '列表', '(met)all(met)', { user: 'all' }, { text: '@troll', quoted: true }, { text: '列表', quoted: true }, { text: '', quoted: true }]) {
      expect(await block('boss', [token, '会话']), JSON.stringify(token)).toContain('没有认出');
      expect(await unblock('boss', [token]), JSON.stringify(token)).toContain('没有认出');
    }
    expect(blocks.list()).toHaveLength(count);
    await store.principals.recordSighting(user('@hash'), { at: 1, scopeKey: GROUP });
    expect(await block('boss', ['@hash'])).toContain('已拉黑 @hash');
    expect(await block('boss', ['typo'])).toContain('还没见过 id 为 typo 的人');
    expect(await block('boss', [{ text: 'quoted id', quoted: true }])).toContain('还没见过 id 为 quoted id 的人');
    expect(await block('boss', ['pest'])).not.toContain('还没见过');
    expect(await block('boss', [{ user: 'stranger' }])).not.toContain('还没见过');
  });

  it('a global block covers the person on every platform', async () => {
    const { block, blocks, store } = await setup();
    await new ChatPeople({ store }).merge({ into: user('troll'), from: user('T1', 'tg'), actor: 'test' });
    await block('boss', ['troll']);
    expect(blocks.covers(user('T1', 'tg'), 'tg/bot/private:T1')).toBe(true);
  });

  it('refuses ordinary members, blocking oneself, owners and (for an admin) other admins', async () => {
    const { block, blocks, store, audits } = await setup();
    await store.grant({ level: 'conversation', key: GROUP, ...user('mod2'), role: 'admin' });
    expect(await block('nobody', ['troll'])).toContain('admin 或 owner');
    expect(await block('boss', ['boss'])).toBe('不能拉黑自己。');
    expect(await block('mod', ['boss'])).toContain('是机器人主人');
    expect(await block('mod', ['mod2'])).toContain('只有主人');
    expect(audits.at(-1)).toMatchObject({ action: 'chat-blocks.chat:add', outcome: 'denied', target: 'qq:mod2' });
    expect(blocks.list()).toEqual([]);
    expect(await block('boss', ['mod2'])).toContain('已拉黑');
  });

  it('protects someone who holds a role below the blocked scope, or on another platform of a global block', async () => {
    const { block, store } = await setup();
    await store.grant({ level: 'adapter', key: 'tg', ...user('T9', 'tg'), role: 'owner' });
    await new ChatPeople({ store }).merge({ into: user('cousin'), from: user('T9', 'tg'), actor: 'test' });
    expect(await block('boss', ['cousin'])).toContain('是机器人主人');
    await store.grant({ level: 'adapter', key: 'qq', ...user('keeper'), role: 'admin' });
    expect(await block('keeper', ['mod'])).toContain('只有主人');
  });

  it('never ignores an owner, even with a block left over', async () => {
    const { block, blocks, store } = await setup();
    await block('boss', ['later']);
    await store.grant({ level: 'global', key: '', ...user('later'), role: 'owner' });
    expect(blocks.covers(user('later'), GROUP)).toBe(false);
  });

  it('unblocks what the sender manages and names what is left', async () => {
    const { block, unblock, blocks } = await setup();
    await block('boss', ['troll', '适配器']);
    await block('mod', ['troll']);
    expect(await unblock('mod', ['troll'])).toBe('已取消拉黑 troll（会话）。\ntroll 仍在更高范围被拉黑（适配器），需要该范围的管理员解除。');
    expect(blocks.covers(user('troll'), GROUP)).toBe(true);
    expect(await unblock('nobody', ['troll'])).toContain('admin 或 owner');
    expect(await unblock('boss', ['troll'])).toBe('已取消拉黑 troll（适配器）。');
    expect(blocks.covers(user('troll'), GROUP)).toBe(false);
    expect(await unblock('boss', ['troll'])).toBe('troll 没有被拉黑。');
  });

  it('lists only the scopes the sender manages, and explains usage', async () => {
    const { block } = await setup();
    await block('boss', ['a']);
    await block('mod', ['b']);
    expect(await block('mod', [])).toBe('已拉黑（对本会话生效）：\nqq:b（会话）');
    expect(await block('boss', ['列表'])).toContain('qq:a（全局）');
    expect(await block('boss', ['a', '火星'])).toContain('用法');
    expect(await block('boss', ['#cp_zzzz'])).toContain('没有 id 以');
    expect(await block('boss', ['a', '会话'], 'qq/bot/private:boss')).toContain('请指定范围');
  });
});

describe('storage', () => {
  it('writes through, reloads and refuses to keep a block it cannot save', async () => {
    const { roles } = await setup();
    const rows = new Map<string, Record<string, unknown>>();
    const model = {
      select: async () => [...rows.values()],
      insert: async (row: Record<string, unknown>) => { rows.set(String(row.id), row); },
      delete: () => ({ where: async ({ id }: { id: string }) => { rows.delete(id); } }),
    };
    const database = { dialect: 'sqlite', started: true, models: new Map([['chat_blocks', model]]) } as never;
    const target = { level: 'global' as const, key: '', ...user('troll') };
    expect(await new ChatBlockStore({ roles, database }).block({ ...target, blockedBy: 'user:1' })).toBe('saved');
    rows.set('bad', { id: 'bad', level: 'nowhere', scope_key: '', adapter: 'qq', user_id: 'x', blocked_at: 1 });
    const reloaded = new ChatBlockStore({ roles, database });
    await reloaded.load();
    expect(reloaded.list()).toMatchObject([{ userId: 'troll', blockedBy: 'user:1' }]);
    expect(await reloaded.unblock(target)).toBe('saved');
    expect([...rows.keys()]).toEqual(['bad']);
    const memory = new ChatBlockStore({ roles, database: { dialect: 'memory', started: true, models: new Map() } as never });
    await memory.load();
    await expect(memory.block(target)).rejects.toBeInstanceOf(ChatBlockStorageUnavailableError);
    expect(memory.list()).toEqual([]);
  });
});

describe.runIf(sqliteAvailable)('project database', () => {
  it('survives a restart on SQLite', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zhin-chat-blocks-'));
    const { roles } = await setup();
    try {
      const open = async () => {
        const host = createDatabaseHost({ dialect: 'sqlite', filename: join(directory, 'data.db') });
        defineChatBlockTable(host);
        await host.start();
        const blocks = new ChatBlockStore({ roles, database: host });
        await blocks.load();
        return { host, blocks };
      };
      const first = await open();
      await first.blocks.block({ level: 'conversation', key: GROUP, ...user('troll'), blockedBy: 'user:1' });
      await first.blocks.block({ level: 'global', key: '', ...user('pest') });
      await first.host.stop();
      const second = await open();
      expect(second.blocks.covers(user('troll'), GROUP)).toBe(true);
      expect(second.blocks.list()).toHaveLength(2);
      await second.blocks.unblock({ level: 'global', key: '', ...user('pest') });
      await second.host.stop();
      const third = await open();
      expect(third.blocks.list()).toMatchObject([{ userId: 'troll', level: 'conversation', key: GROUP, blockedBy: 'user:1' }]);
      await third.host.stop();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

describe('chat-blocks.* Console RPC', () => {
  it('needs iam.manage at the scope, never blocks an owner, and lists the scope and below', async () => {
    const { blocks, roles, store } = await setup();
    const events: unknown[] = [];
    const call = (type: string, data: Record<string, unknown>, scope = '') => dispatchChatBlocksConsoleRpc({ type, data, requestId: 1 }, {
      blocks, roles, actor: 'user:1', publishEvent: (...event) => { events.push(event); },
      authorize: ({ key }) => scope === '' || key === scope || key?.startsWith(`${scope}/`) === true });
    expect(await dispatchChatBlocksConsoleRpc({ type: 'chat-roles.list' }, {})).toBeNull();
    expect((await dispatchChatBlocksConsoleRpc({ type: 'chat-blocks.list', data: { level: 'global' } }, { blocks, roles }))?.status).toBe(403);
    expect(await call('chat-blocks.add', { level: 'global', ...user('boss') })).toMatchObject({ status: 409, body: { code: 'target-owner' } });
    expect((await call('chat-blocks.add', { level: 'global', ...user('troll') }, 'qq'))?.status).toBe(403);
    expect((await call('chat-blocks.add', { level: 'adapter', key: 'qq', ...user('x', 'tg') }))?.status).toBe(400);
    expect(await call('chat-blocks.add', { level: 'adapter', key: 'qq', ...user('troll') }, 'qq')).toMatchObject({ body: { data: { status: 'saved' } } });
    expect(events).toEqual([['chat-blocks:updated', { level: 'adapter', key: 'qq' }]]);
    await call('chat-blocks.add', { level: 'global', ...user('troll') });
    expect(await call('chat-blocks.list', { level: 'adapter', key: 'qq' }, 'qq'))
      .toMatchObject({ body: { data: { blocks: [{ level: 'adapter', key: 'qq', userId: 'troll', blockedBy: 'user:1' }] } } });
    expect(await call('chat-blocks.remove', { level: 'adapter', key: 'qq', ...user('troll') })).toMatchObject({ body: { data: { status: 'saved' } } });
    expect(blocks.list().map(entry => entry.level)).toEqual(['global']);
    // An admin of a conversation elsewhere needs `iam.manage` there too.
    await store.grant({ level: 'global', key: '', ...user('deputy'), role: 'admin' });
    expect(await call('chat-blocks.add', { level: 'adapter', key: 'qq', ...user('deputy') }, 'qq')).toMatchObject({ status: 403, body: { code: 'target-admin' } });
    expect((await call('chat-blocks.add', { level: 'adapter', key: 'qq', ...user('mod') }, 'qq'))?.status).toBe(200);
    expect((await call('chat-blocks.add', { level: 'adapter', key: 'qq', ...user('deputy') }))?.status).toBe(200);
  });
});

class TestEndpoint implements Endpoint {
  readonly sent: unknown[] = [];
  readonly [endpointSpec] = createEndpointSpecification(this, {
    start() {}, open() {}, close() {}, stop() {},
    send: request => { this.sent.push(request.payload); return 'sent'; },
  });
}
class TestAdapter extends Adapter<TestEndpoint> { protected createEndpoint() { return new TestEndpoint(); } }

describe('inbound', () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

  it('a blocked sender reaches nothing, is recorded with the reason, and is heard again once unblocked', async () => {
    const { blocks } = await setup();
    const root = rootPluginId();
    const qq = childPluginId(root, 'qq');
    const events = new MemoryConversationEventStore();
    const append = vi.spyOn(events, 'append');
    let copy: 'first' | 'duplicate' = 'first';
    const im = new ImRuntime({ conversationEvents: events, inboundDeduper: { claim: () => copy }, blockedSender: blocks.blockedSender });
    const agent = vi.fn<IngressRoute['route']>(async () => true);
    const adapter = new TestAdapter();
    const slot = createCapabilitySlot({ owner: qq, feature: adapterFeatureId, localName: 'qq', source: '/project/qq/index.ts',
      definition: defineAdapter({ capabilities: ['inbound', 'outbound'], profile: { default: { delivery: { send: true } } }, createAdapter: () => adapter }) });
    const state: SnapshotState = {
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@test/root', packageRoot: '/project', children: [qq] }],
        [qq, { id: qq, instanceKey: 'qq', packageName: '@test/qq', packageRoot: '/project/qq', parent: root, children: [] }]]) as never,
      config: new Map([[root, {}], [qq, { endpoints: [{ id: 'bot' }] }]]),
      resources: new Map([[root, new Map<string, unknown>([[endpointEventGatewayToken.id, im.endpointEvents], [ingressRouteToken.id, { route: agent }], [roomMembershipToken.id, { isMember: () => false, hasRoom: () => true }]])],
        [qq, new Map([[endpointEventGatewayToken.id, im.endpointEvents]])]]),
      capabilities: new Map<CapabilityId, CapabilitySlot>([[slot.id, slot]]), projections: new Map(),
    };
    const index = await AdapterIndex.create([slot], createSnapshotView(0, state), new AbortController().signal);
    const snapshots = new SnapshotStore({ ...state, projections: new Map<FeatureId, unknown>([[adapterFeatureId, index]]) });
    im.attach(snapshots);
    await index.start();
    index.open();
    cleanups.push(async () => { await index.stop(); await snapshots.close(); });
    const endpoint = adapter.getEndpoint(adapter.list()[0]!.instanceId)!;
    const poked = vi.fn();
    im.sceneEvents.subscribe(poked);
    let sequence = 0;
    const conversation = { endpoint: { id: 'qq', adapter: 'qq' }, kind: 'group' as const, id: 'room' };
    const send = (sender: string) => endpoint[endpointSpec].events.message({ conversation, content: 'hi', mentioned: true, endpointId: 'bot',
      sender: { id: sender }, event: {}, message: { conversation, id: `m${(sequence += 1)}` } });
    const poke = (sender: string) => (endpoint[endpointSpec].events as unknown as { emit(name: string, payload: unknown): Promise<unknown> }).emit('notice.receive', { id: `n${(sequence += 1)}`, type: 'notice', name: 'notice.group.poke',
      timestamp: 1, metadata: {}, conversation: { kind: 'group', id: 'room' }, actor: { id: sender }, target: { id: 'bot' } });

    await blocks.block({ level: 'global', key: '', ...user('troll') });
    await send('troll');
    await poke('troll');
    expect(agent).not.toHaveBeenCalled();
    expect(poked).not.toHaveBeenCalled();
    expect(endpoint.sent).toEqual([]);
    expect(im.messageOutcomes.list()).toMatchObject([{ outcome: 'filtered_by_policy', reason: 'sender_blocked' }]);
    // The copy another bot of the room records is background for nobody either.
    copy = 'duplicate';
    await send('troll');
    await send('alice');
    copy = 'first';
    expect(im.messageOutcomes.list().filter(entry => entry.outcome === 'dropped_duplicate')).toHaveLength(2);
    expect(append.mock.calls.flatMap(([event]) => event.type === 'message.interaction_answered' ? [event.message.id] : [])).toEqual(['m1', 'm3']);
    await send('alice');
    await poke('alice');
    expect(agent).toHaveBeenCalledTimes(1);
    expect(poked).toHaveBeenCalledTimes(1);
    await blocks.unblock({ level: 'global', key: '', ...user('troll') });
    await send('troll');
    expect(agent).toHaveBeenCalledTimes(2);
  });
});

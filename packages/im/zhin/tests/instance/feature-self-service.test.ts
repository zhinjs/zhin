import { AMBIENT_FEATURE_ID, inboundOutcomeSink } from '@zhin.js/core/runtime';
import { describe, expect, it, vi } from 'vitest';
import {
  applyConfigPatches, childPluginId, createCapabilitySlot, featureId, rootPluginId,
  type CapabilitySlot, type PluginId, type RuntimeConfigDocument, type RuntimeSnapshot,
} from '@zhin.js/kernel';
import { CommandIndex, type CommandDefinition } from '@zhin.js/command';
import type { ConsoleConfigPatchRequest, ConsoleConfigPatchResult } from '@zhin.js/console';
import type { ConsoleAuditEntry } from '@zhin.js/http';
import { FeatureOverrideStore } from '../../src/instance/console/feature-override-store.js';
import { dispatchFeatureConsoleRpc } from '../../src/instance/console/console-feature-rpc.js';
import { ChatPeople } from '../../src/instance/chat-people.js';
import {
  ChatRoleService, ChatRoleStore, type InstanceChatRoleService,
} from '../../src/instance/chat-roles.js';
import {
  DEFAULT_FEATURE_SELF_SERVICE, executeFeatureChat, executeRoleChat, featureChatActor, featureChatActorFailureText, featureChatTokens,
  FeatureChatRefusal, installFeatureSelfService, readFeatureSelfServiceConfig, resolveFeatureChatActor, runFeatureChat, runRoleChat,
  type FeatureChatActor, type FeatureSelfServiceConfig,
} from '../../src/instance/feature-self-service.js';
import { executeOwnerClaim, ChatOwnerClaim } from '../../src/instance/chat-owner-claim.js';
import { executeIdentityBind, installChatIdentityBind } from '../../src/instance/chat-identity-bind.js';

const root = rootPluginId();
const repeater = childPluginId(root, 'repeater');
const rss = childPluginId(root, 'rss');
const qq = childPluginId(root, 'qq');
const tg = childPluginId(root, 'tg');
const cache = childPluginId(root, 'cache');
const tgOnly = childPluginId(root, 'tg-only');
const welcome = childPluginId(root, 'welcome');
const games = childPluginId(root, 'games');
const gamesRps = childPluginId(games, 'rps');

const repeaterSchema = {
  type: 'object', additionalProperties: false,
  'x-zhin-config': { levels: ['global', 'adapter', 'endpoint', 'conversation'], conversationFields: ['threshold', 'cooldown', 'greeting'], selfServiceFields: ['threshold', 'greeting'] },
  properties: { overrides: { type: 'object' }, threshold: { type: 'integer', minimum: 2 }, cooldown: { type: 'integer' }, greeting: { type: 'string' } },
};

function snapshot(qqConfig: unknown = {}, extra = 0): RuntimeSnapshot {
  const node = (id: PluginId, instanceKey: string, configSchema?: object) => ({ id, instanceKey, packageName: `@x/${instanceKey}`,
    packageRoot: `/x/${instanceKey}`, parent: id === root ? undefined : root, children: [], ...(configSchema ? { configSchema } : {}) });
  const slot = (owner: PluginId, feature: string, localName: string, definition: object = {}) =>
    [`${owner}:${feature}:${localName}`, { id: `${owner}:${feature}:${localName}`, owner, feature, localName, definition }] as const;
  const extras = Array.from({ length: extra }, (_, index) => childPluginId(root, `extra-${String(index).padStart(2, '0')}`));
  return {
    generation: 1, root, config: new Map<PluginId, unknown>([[qq, qqConfig], [welcome, { enabled: false }]]), resources: new Map(),
    // Chat-facing capabilities decide what `功能 列表` shows; adapters and service-only plugins have none.
    capabilities: new Map([
      slot(repeater, 'zhin.middleware', 'repeat'), slot(rss, 'zhin.command', 'rss'), slot(welcome, 'zhin.handler', 'notice/group'),
      slot(tgOnly, 'zhin.command', 'sticker', { adapter: 'telegram' }), slot(gamesRps, 'zhin.command', 'rps'),
      slot(cache, 'zhin.tool', 'lookup'), slot(qq, 'zhin.adapter', 'qq'), slot(tg, 'zhin.adapter', 'tg'),
      ...extras.map(id => slot(id, 'zhin.command', 'run')),
    ]) as never,
    tree: new Map([[root, node(root, 'root')], [repeater, node(repeater, 'repeater', repeaterSchema)], [rss, node(rss, 'rss')],
      [qq, node(qq, 'qq')], [tg, node(tg, 'tg')], [cache, node(cache, 'cache')], [tgOnly, node(tgOnly, 'tg-only')],
      [welcome, node(welcome, 'welcome')], [games, { ...node(games, 'games'), children: [gamesRps] }],
      [gamesRps, { id: gamesRps, instanceKey: 'rps', packageName: '@x/rps', packageRoot: '/x/rps', parent: games, children: [] }],
      ...extras.map(id => [id, node(id, id.split('/').at(-1)!)] as const)]) as never,
    projections: new Map([[featureId('zhin.adapter'), {
      owner: (id: string) => id.startsWith('tg:') ? tg : qq,
      endpointEntry: (id: string) => ({ desired: { endpointId: id.split(':')[1] } }),
    }]]),
  };
}

const base: RuntimeConfigDocument = {
  configVersion: 2, plugins: { repeater: '@x/repeater', rss: '@x/rss', qq: '@x/qq', tg: '@x/tg', cache: '@x/cache', 'tg-only': '@x/tg-only',
    welcome: '@x/welcome', games: '@x/games', old: '@x/old' },
  disable_plugins: ['old'], welcome: { enabled: false },
  qq: { endpoints: [{ id: 'bot-1' }, { id: 'bot-2' }] }, tg: { endpoints: [{ id: 'news' }] },
  repeater: { threshold: 3 },
};

const on: FeatureSelfServiceConfig = { ...DEFAULT_FEATURE_SELF_SERVICE, enabled: true };

let current = snapshot();

async function harness(config: FeatureSelfServiceConfig = on, owners: Record<string, string> = { 'qq/bot-1': 'boss' }, globalOwners: string[] = [],
  conversations: FeatureOverrideStore = new FeatureOverrideStore(), extra = 0) {
  // ADR 0057 §2: the endpoint level lives in the override store (repeater is off on qq/bot-2).
  conversations.seed([{ plugin: 'repeater', key: 'qq/bot-2', enabled: false, patch: {} }]);
  const document = structuredClone(base);
  for (let index = 0; index < extra; index += 1) (document.plugins as Record<string, string>)[`extra-${String(index).padStart(2, '0')}`] = '@x/extra';
  const state = { document, revision: 1 };
  const patches: ConsoleConfigPatchRequest[] = [];
  /** Second argument of every configuration write: chat never passes `.env` authority. */
  const authorities: unknown[] = [];
  const configuration = {
    async readProject() { return { revision: `r${state.revision}`, exists: true, value: structuredClone(state.document) }; },
    async patch(request: ConsoleConfigPatchRequest, authority?: unknown): Promise<ConsoleConfigPatchResult> {
      patches.push(request);
      authorities.push(authority);
      state.document = applyConfigPatches(state.document, request.patches as never);
      state.revision += 1;
      return { status: 'saved', revision: `r${state.revision}`, restartRequired: false, paths: [], missingEnv: [], message: 'ok' };
    },
  };
  const roles: InstanceChatRoleService = new ChatRoleService({ store: new ChatRoleStore() });
  for (const [key, userId] of Object.entries(owners)) await roles.store.grant({ level: 'endpoint', key, adapter: key.split('/')[0]!, userId, role: 'owner' });
  for (const userId of globalOwners) await roles.store.grant({ level: 'global', key: '', adapter: 'qq', userId, role: 'owner' });
  const snap = snapshot({}, extra);
  current = snap;
  const audits: ConsoleAuditEntry[] = [];
  const setGlobalEnabled = vi.fn(async () => undefined);
  const deps = {
    config, roles, audit: (entry: ConsoleAuditEntry) => { audits.push(entry); }, pending: new Map(), code: () => '123456',
    context: { configuration, snapshots: { acquire: () => ({ value: snap, release() {} }) as never }, stores: { overrides: conversations }, setGlobalEnabled },
  };
  const run = (actor: FeatureChatActor | undefined, text: string, locale: 'zh-CN' | 'en' = 'zh-CN', clientAdapter?: string) =>
    executeFeatureChat({ tokens: text.split(' ').filter(Boolean), actor, locale, ...(clientAdapter ? { clientAdapter } : {}) }, deps);
  /** As the installed command parses it: quote-aware tokens from the message text. */
  const say = (actor: FeatureChatActor | undefined, text: string) =>
    executeFeatureChat({ tokens: featureChatTokens({ segments: [{ type: 'text', data: { text } }], args: [] }), actor, locale: 'zh-CN' }, deps);
  const role = (actor: FeatureChatActor | undefined, text: string) =>
    executeRoleChat({ tokens: text.split(' ').filter(Boolean), actor, locale: 'zh-CN' }, deps);
  return { run, say, role, conversations, roles, audits, state, patches, authorities, setGlobalEnabled, deps };
}

function actor(options: { user?: string; key?: string; standing?: 'owner' | 'admin' | 'member' } = {}): FeatureChatActor {
  const key = options.key ?? 'qq/bot-1/group:100';
  const [alias, endpointId] = key.split('/') as [string, string];
  return {
    identity: { adapter: alias, userId: options.user ?? 'u1' }, conversationKey: key, endpointKey: `${alias}/${endpointId}`,
    kind: key.includes('/private:') ? 'private' : 'group',
    context: { conversationKey: key, ...(options.standing ? { platform: { standing: options.standing } } : {}) },
  };
}

const DENIED = '你在该范围没有 admin 角色。请联系本机器人的主人授予，或由主人在 Console「聊天角色」页授予。';
/** ADR 0060 §5.3: group owners / admins are told their platform standing is not a zhin role. */
const DENIED_STANDING = '你是本群群主 / 管理员，但平台身份不等于 zhin 角色；该范围需要 zhin 的 admin 角色。请联系本机器人的主人授予，或由主人在 Console「聊天角色」页授予。';
const NO_OWNER_HINT = '本机器人还没有主人：部署者可在私聊中直接向机器人发送「认领 <码>」（不需要命令前缀；码见 zhin status）。';
const OWNER_DENIED = 'owner 只能由更高层的 owner 授予或撤销；全局 owner 在 Console「聊天角色」页授予。';

/** zhin roles come only from grants: make `user` a conversation admin (ADR 0056 §4, revised 2026-11-12). */
async function promote(roles: InstanceChatRoleService, user = 'u1', key = 'qq/bot-1/group:100') {
  await roles.store.grant({ level: 'conversation', key, adapter: key.split('/')[0]!, userId: user, role: 'admin' });
}

describe('in-chat feature self-service (ADR 0055 §7, roles per ADR 0056)', () => {
  it('refuses and audits a change while another process holds the SQLite lock', async () => {
    const overrides = new FeatureOverrideStore();
    const h = await harness(on, { 'qq/bot-1': 'boss' }, [], overrides);
    vi.spyOn(overrides, 'write').mockRejectedValue(Object.assign(new Error('database is locked'), { errcode: 5 }));
    expect(await h.run(actor({ user: 'boss' }), '关闭 repeater')).toBe('操作失败：数据库正忙，请稍后重试');
    expect(h.audits.at(-1)).toMatchObject({ outcome: 'error' });
  });

  it('is off by default and reads features.selfService', async () => {
    expect(readFeatureSelfServiceConfig({})).toEqual(DEFAULT_FEATURE_SELF_SERVICE);
    expect(DEFAULT_FEATURE_SELF_SERVICE).toEqual({ enabled: false });
    expect(readFeatureSelfServiceConfig({ features: { selfService: { enabled: true } } })).toEqual({ enabled: true });
    const { run, role } = await harness(DEFAULT_FEATURE_SELF_SERVICE);
    expect(await run(actor({ standing: 'owner' }), '关闭 rss')).toContain('未开启');
    expect(await role(actor({ standing: 'owner' }), '列表')).toContain('未开启');
  });

  it('refuses senders without zhin admin at the scope; platform group owners / admins get nothing', async () => {
    const { run, conversations } = await harness();
    // No global owner yet: the denial also points at the claim code (ADR 0060 §3.3).
    expect(await run(actor({ standing: 'member' }), '关闭 rss')).toBe(`${DENIED}\n${NO_OWNER_HINT}`);
    // Platform standing is a separate dimension and never becomes a zhin role; the reply says so (ADR 0060 §5.3).
    expect(await run(actor({ standing: 'admin' }), '关闭 rss')).toBe(`${DENIED_STANDING}\n${NO_OWNER_HINT}`);
    expect(await run(actor({ standing: 'owner' }), '关闭 rss')).toBe(`${DENIED_STANDING}\n${NO_OWNER_HINT}`);
    expect(conversations.list('conversation')).toEqual([]);
    // trusted is not enough; with a global owner the claim hint is gone.
    const trusted = await harness();
    await trusted.roles.store.grant({ level: 'endpoint', key: 'qq/bot-1', adapter: 'qq', userId: 't', role: 'trusted' });
    await trusted.roles.store.grant({ level: 'global', key: '', adapter: 'qq', userId: 'boss', role: 'owner' });
    expect(await trusted.run(actor({ user: 't' }), '关闭 rss')).toBe(DENIED);
  });

  it('lets a conversation admin manage only the current conversation, audited', async () => {
    const { run, conversations, audits, roles } = await harness();
    await promote(roles);
    const admin = actor({ standing: 'admin' });
    expect(await run(admin, '关闭 rss')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('rss', 'qq/bot-1/group:100')).toMatchObject({ enabled: false, updatedBy: 'chat:qq:u1',
      operator: { source: 'chat', adapter: 'qq', userId: 'u1' } });
    expect(audits.at(-1)).toMatchObject({ actor: 'chat:qq:u1', action: 'feature.chat:disable', target: 'conversation:qq/bot-1/group:100', outcome: 'ok',
      detail: { plugin: 'rss', level: 'conversation' } });
    expect(await run(admin, '关闭 rss 账号')).toBe(DENIED);
    expect(audits.at(-1)).toMatchObject({ outcome: 'denied', target: 'endpoint:qq/bot-1' });
    expect(await run(admin, 'enable rss conversation', 'en')).toBe('Saved (conversation level), effective now.');
    expect(conversations.get('rss', 'qq/bot-1/group:100')).toBeUndefined();
    // Private conversations: no conversation-level writes from chat.
    expect(await run(actor({ key: 'qq/bot-1/private:9', user: 'boss' }), '关闭 rss')).toContain('只能在 Console 修改');
  });

  it('limits field writes to selfServiceFields and validates values', async () => {
    const { run, conversations, roles } = await harness();
    await promote(roles);
    const admin = actor({ standing: 'owner' });
    expect(await run(admin, '设置 repeater threshold 5')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ threshold: 5 });
    expect(await run(admin, '设置 repeater cooldown 5')).toBe('字段 cooldown 不允许在聊天中修改。');
    expect(await run(admin, '设置 repeater threshold 1')).toContain('校验失败');
    expect(await run(admin, '设置 rss maxItems 1')).toBe('字段 maxItems 不允许在聊天中修改。');
    expect(await run(admin, '重置 repeater')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')).toBeUndefined();
  });

  it('refuses writes when the project database cannot persist overrides (memory, MongoDB, Redis), at every stored level', async () => {
    const store = new FeatureOverrideStore({ database: { dialect: 'mongodb', started: true, models: { get: () => undefined } } as never });
    await store.load();
    const { run, roles, patches } = await harness(on, { 'qq/bot-1': 'boss' }, [], store);
    await promote(roles);
    const refused = '未保存：功能覆盖需要关系型项目数据库（sqlite / mysql / pg），当前数据库不支持持久化。';
    expect(await run(actor(), '关闭 rss')).toBe(refused);
    expect(await run(actor(), '关闭 rss', 'en')).toBe('Not saved: feature overrides need a relational project database (sqlite / mysql / pg); the current database cannot persist them.');
    expect(await run(actor({ user: 'boss' }), '关闭 rss 账号')).toBe(refused);
    expect(store.list('conversation')).toEqual([]);
    expect(store.get('rss', 'qq/bot-1')).toBeUndefined();
    expect(patches).toEqual([]);
  });

  it('never plants environment references from chat, at any level', async () => {
    const { run, conversations, roles, patches, deps } = await harness(on, { 'qq/bot-1': 'boss' }, ['root']);
    await promote(roles);
    const refused = '聊天中不能写入环境变量引用（$ 加花括号的占位符或 env://），未保存。';
    // Even a Console-side allowance on the shared context is never inherited by chat.
    (deps.context as Record<string, unknown>).mayReferenceEnvironment = () => true;
    expect(await run(actor(), '设置 repeater threshold ${SECRET}')).toBe(refused);
    expect(await run(actor({ user: 'boss' }), '设置 repeater threshold ${SECRET} 账号')).toBe(refused);
    expect(await run(actor({ user: 'root' }), '设置 repeater threshold env://SECRET 全局')).toBe(refused);
    expect(await run(actor({ user: 'root' }), '设置 repeater threshold ["${A:-x}"] 适配器')).toBe(refused);
    expect(conversations.list('conversation')).toEqual([]);
    expect(patches).toEqual([]);
  });

  it('writes global fields without .env authority, so a secret literal is refused by the store (#1250 security review)', async () => {
    const { run, roles, patches, authorities } = await harness(on, {}, ['root']);
    await promote(roles);
    await run(actor({ user: 'root' }), '设置 repeater threshold 7 全局');
    expect(patches).toHaveLength(1);
    // No `{ environmentWrite: true }`: the configuration store refuses to move values into `.env`.
    expect(authorities).toEqual([undefined]);
  });

  it('refuses to enable or change a plugin locked above and names the level', async () => {
    const { run, conversations, roles } = await harness();
    await promote(roles, 'u1', 'qq/bot-2/group:5');
    const admin = actor({ key: 'qq/bot-2/group:5', standing: 'owner' });
    expect(await run(admin, '开启 repeater')).toBe('repeater 已在账号层停用，下级不能开启或修改开关。');
    expect(await run(admin, '关闭 repeater')).toBe('repeater 已在账号层停用，下级不能开启或修改开关。');
    expect(conversations.list('conversation')).toEqual([]);
    const list = await run(admin, '列表');
    expect(list).toContain('repeater：停用（账号层停用，已锁定）');
    expect(list).toContain('rss：启用');
    expect(list).toContain('你的角色：admin@会话 qq/bot-2/group:5');
  });

  it('treats a stored account owner as endpoint owner and writes the override store, not the configuration file', async () => {
    const { run, state, patches, conversations } = await harness();
    const owner = actor({ user: 'boss' });
    expect(await run(owner, '关闭 rss 账号')).toBe('已保存（账号层），立即生效。');
    expect(conversations.get('rss', 'qq/bot-1')).toMatchObject({ level: 'endpoint', enabled: false, patch: {}, updatedBy: 'chat:qq:boss' });
    expect(state.document.rss).toBeUndefined();
    expect(patches).toEqual([]);
    expect(await run(owner, '关闭 rss 适配器')).toBe(DENIED);
    expect(await run(actor({ user: 'boss', key: 'qq/bot-2/group:1' }), '关闭 rss')).toBe(DENIED);
    expect(await run(owner, '开启 rss')).toBe('rss 已在账号层停用，下级不能开启或修改开关。');
  });

  it('inherits downward: an adapter admin manages its endpoints and conversations, not other adapters', async () => {
    const { run, roles, state, conversations } = await harness();
    await roles.store.grant({ level: 'adapter', key: 'qq', adapter: 'qq', userId: 'alice', role: 'admin' });
    const alice = actor({ user: 'alice' });
    expect(await run(alice, '关闭 rss')).toBe('已保存（会话层），立即生效。');
    expect(await run(alice, '设置 repeater threshold 4 账号')).toBe('已保存（账号层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1')?.patch).toEqual({ threshold: 4 });
    expect(state.document.repeater).toEqual({ threshold: 3 });
    expect(await run(alice, '关闭 rss 适配器')).toBe('已保存（适配器层），立即生效。');
    expect(conversations.get('rss', 'qq')).toMatchObject({ level: 'adapter', enabled: false });
    expect(await run(alice, '关闭 rss 全局')).toBe(DENIED);
    expect(await run(actor({ user: 'alice', key: 'tg/news/group:1' }), '关闭 rss')).toBe(`${DENIED}\n${NO_OWNER_HINT}`);
    expect(conversations.list('conversation')).toHaveLength(1);
  });

  it('lets the same person hold different roles in different scopes', async () => {
    const { run, roles } = await harness();
    await roles.store.grant({ level: 'endpoint', key: 'qq/bot-1', adapter: 'qq', userId: 'carol', role: 'admin' });
    await roles.store.grant({ level: 'conversation', key: 'qq/bot-2/group:9', adapter: 'qq', userId: 'carol', role: 'admin' });
    expect(await run(actor({ user: 'carol', key: 'qq/bot-1/group:1' }), '关闭 rss 账号')).toBe('已保存（账号层），立即生效。');
    expect(await run(actor({ user: 'carol', key: 'qq/bot-2/group:9' }), '关闭 rss')).toBe('已保存（会话层），立即生效。');
    expect(await run(actor({ user: 'carol', key: 'qq/bot-2/group:9' }), '关闭 rss 账号')).toBe(DENIED);
    expect(await run(actor({ user: 'carol', key: 'qq/bot-2/group:8' }), '关闭 rss')).toBe(DENIED);
  });

  it('takes quoted values and the rest of the text as the value of 设置 (#1250)', async () => {
    const { say, conversations, roles } = await harness();
    await promote(roles);
    const admin = actor();
    expect(featureChatTokens({ segments: [{ type: 'text', data: { text: '设置 repeater greeting "欢迎 {name}" 账号' } }], args: [] }))
      .toEqual(['设置', 'repeater', 'greeting', { text: '欢迎 {name}', quoted: true }, '账号']);
    expect(featureChatTokens({ segments: [{ type: 'text', data: { text: '设置 a b \u201C你好 世界\u201D \u300C一 二\u300D \'x y\'' } }], args: [] }))
      .toEqual(['设置', 'a', 'b', { text: '你好 世界', quoted: true }, { text: '一 二', quoted: true }, { text: 'x y', quoted: true }]);
    expect(await say(admin, '设置 repeater greeting "欢迎 {name}"')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '欢迎 {name}' });
    expect(await say(admin, '设置 repeater greeting \u201C欢迎新人 {name}\u201D')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '欢迎新人 {name}' });
    // Unquoted: everything after the field is the value; a trailing level word is still the level.
    expect(await say(admin, '设置 repeater greeting 欢迎 大家 光临')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '欢迎 大家 光临' });
    expect(await say(admin, '设置 repeater greeting 欢迎 {name} 账号')).toBe(DENIED);
    expect(await say(admin, '设置 repeater greeting "会话"')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '会话' });
    // A quoted trailing level word is part of the value, never the level (#1250 review).
    expect(await say(admin, '设置 repeater greeting 欢迎 "会话"')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '欢迎 会话' });
    expect(await say(admin, '设置 repeater greeting 你好 "账号"')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')?.patch).toEqual({ greeting: '你好 账号' });
    // Unquoted, the same trailing word is still the level.
    expect(await say(admin, '设置 repeater greeting 你好 账号')).toBe(DENIED);
    // A quoted word in a level position elsewhere is not a level either.
    expect(await say(admin, '关闭 repeater "会话"')).toContain('用法');
    expect(await say(admin, '设置 repeater greeting')).toContain('用法');
  });

  it('refuses to switch interjection on while the configuration has no ai.trigger.ambient (review of #1281)', async () => {
    const { run, conversations, roles } = await harness();
    await promote(roles);
    const admin = actor();
    expect(await run(admin, '开启 插话')).toBe('插话未在配置中启用（缺少 ai.trigger.ambient），请先在配置里开启；未保存。');
    expect(await run(admin, '关闭 插话')).toBe('插话未在配置中启用（缺少 ai.trigger.ambient），请先在配置里开启；未保存。');
    expect(await run(admin, 'enable ambient', 'en')).toBe('Interjection is not enabled in the configuration (no ai.trigger.ambient); enable it there first. Not saved.');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toBeUndefined();
    expect(await run(admin, '列表')).toContain('插话：停用（配置中未启用插话：缺少 ai.trigger.ambient）');
  });

  it('switches group interjection per conversation as a feature, locked from above (ADR 0062 §23)', async () => {
    const { run, conversations, roles, audits, state } = await harness();
    (state.document as Record<string, unknown>).ai = { trigger: { ambient: {} } };
    await promote(roles);
    const admin = actor();
    expect(await run(admin, '列表')).toContain('插话：停用');
    expect(await run(admin, '开启 插话')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toMatchObject({ patch: { engage: true } });
    expect(audits.at(-1)).toMatchObject({ action: 'feature.chat:enable', outcome: 'ok', detail: { plugin: AMBIENT_FEATURE_ID } });
    expect(await run(admin, '列表')).toContain('插话：启用');
    expect(await run(admin, '关闭 插话')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toMatchObject({ enabled: false });
    expect(await run(admin, '重置 插话')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toBeUndefined();
    // The global default is the configuration file, never written from chat.
    expect(await run(actor({ user: 'boss' }), '关闭 插话 全局')).toContain('ai.trigger.ambient');
    // An endpoint owner switches it off for the whole account; the conversation below is locked.
    expect(await run(actor({ user: 'boss' }), 'disable ambient endpoint', 'en')).toBe('Saved (endpoint level), effective now.');
    expect(await run(admin, '开启 插话')).toBe('插话 已在账号层停用，下级不能开启或修改开关。');
  });

  it('reads the file default with the runtime platform name, not the adapter alias (review of #1281)', async () => {
    const icqq = snapshot();
    const capabilities = new Map(icqq.capabilities);
    for (const [id, slot] of capabilities) if (slot.owner === qq && String(slot.feature) === 'zhin.adapter') capabilities.set(id, { ...slot, localName: 'icqq~bot-1' });
    const document = { ...structuredClone(base), ai: { trigger: { ambient: { conversations: ['icqq:100'] } } } };
    const overrides = new FeatureOverrideStore();
    const context = {
      authScope: 'test', authorize: () => true,
      configuration: { async readProject() { return { revision: 'r1', exists: true, value: structuredClone(document) }; } },
      snapshots: { acquire: () => ({ value: { ...icqq, capabilities }, release() {} }) },
      stores: { overrides },
    } as never;
    const get = async (key: string) => ((await dispatchFeatureConsoleRpc({ type: 'feature.get', data: { plugin: AMBIENT_FEATURE_ID, level: 'conversation', key } }, context))!
      .body.data as { enabled: boolean; sources: Record<string, string> });
    // The allowlist says `icqq:100`; the adapter instance alias is `qq`.
    expect(await get('qq/bot-1/group:100')).toMatchObject({ enabled: true, sources: { '/enabled': 'global' } });
    expect(await get('qq/bot-1/group:200')).toMatchObject({ enabled: false });
    document.ai.trigger.ambient.conversations = ['qq:100'];
    expect(await get('qq/bot-1/group:100')).toMatchObject({ enabled: false });
  });

  it('marks interjection as disabled and locked at global in feature.get without the configuration section (review of #1281)', async () => {
    const overrides = new FeatureOverrideStore();
    overrides.seed([{ plugin: AMBIENT_FEATURE_ID, key: 'qq/bot-1/group:100', patch: { engage: true } }]);
    const context = {
      authScope: 'test', authorize: () => true,
      configuration: { async readProject() { return { revision: 'r1', exists: true, value: structuredClone(base) }; } },
      snapshots: { acquire: () => ({ value: snapshot(), release() {} }) },
      stores: { overrides },
    } as never;
    const data = { plugin: AMBIENT_FEATURE_ID, level: 'conversation', key: 'qq/bot-1/group:100' };
    const got = await dispatchFeatureConsoleRpc({ type: 'feature.get', data }, context);
    expect(got!.body.data).toMatchObject({ enabled: false, lockedBy: 'global' });
    const set = await dispatchFeatureConsoleRpc({ type: 'feature.set-enabled', data: { ...data, enabled: true } }, context);
    expect(set).toMatchObject({ status: 409, body: { success: false, code: 'ambient-not-configured' } });
    expect(String(set!.body.error)).toContain('ai.trigger.ambient');
  });

  it('keeps a locked level\'s switch on reset and reports success, like a Plugin (review of #1281)', async () => {
    const { run, conversations, roles, state } = await harness();
    (state.document as Record<string, unknown>).ai = { trigger: { ambient: {} } };
    await promote(roles);
    const admin = actor();
    expect(await run(admin, '关闭 插话')).toBe('已保存（会话层），立即生效。');
    expect(await run(actor({ user: 'boss' }), '关闭 插话 账号')).toBe('已保存（账号层），立即生效。');
    expect(await run(admin, '重置 插话')).toBe('没有变化。');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toMatchObject({ enabled: false });
    expect(await run(admin, '开启 插话')).toBe('插话 已在账号层停用，下级不能开启或修改开关。');
    // Unlocked again: the reset removes the conversation switch.
    expect(await run(actor({ user: 'boss' }), '重置 插话 账号')).toBe('已保存（账号层），立即生效。');
    expect(await run(admin, '重置 插话')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get(AMBIENT_FEATURE_ID, 'qq/bot-1/group:100')).toBeUndefined();
  });

  it('lists only chat-facing plugins for this conversation, with configuration and global switches, paginated (#1250)', async () => {
    const { run } = await harness();
    const owner = actor({ user: 'boss' });
    const list = await run(owner, '列表', 'zh-CN', 'icqq');
    expect(list).toContain('rss：启用');
    expect(list).toContain('repeater：启用');
    expect(list).toContain('games：启用');
    expect(list).toContain('games/rps：启用');
    expect(list).toContain('welcome：停用（配置 enabled: false）');
    expect(list).toContain('old：停用（全局停用）');
    // Adapters, service-only plugins and plugins whose commands target another platform are not listed.
    for (const hidden of ['qq：', 'tg：', 'cache：', 'tg-only：']) expect(list).not.toContain(hidden);
    expect(list).not.toContain('第 1/');
    // The same plugin applies where its adapter matches.
    expect(await run(owner, '列表', 'zh-CN', 'telegram')).toContain('tg-only：启用');
    expect(await run(owner, '列表 x')).toContain('用法');
    expect(await run(owner, '列表 2')).toBe('页码超出范围：共 1 页。请使用「功能 列表 <页码>」。');
  });

  it('pages a long feature list in the command-menu style', async () => {
    const { run } = await harness(on, { 'qq/bot-1': 'boss' }, [], new FeatureOverrideStore(), 20);
    const owner = actor({ user: 'boss' });
    const first = await run(owner, '列表');
    expect(first).toContain('第 1/2 页 · 共 28 项');
    expect(first).toContain('下一页：功能 列表 2');
    expect(first.split('\n').filter(line => /：(启用|停用)/u.test(line)).length).toBe(15);
    const second = await run(owner, '列表 2');
    expect(second).toContain('第 2/2 页 · 共 28 项');
    // ADR 0062 §23: group interjection is listed after the plugins.
    expect(second).toContain('插话：停用');
    expect(second).not.toContain('下一页');
    expect(second).toContain('你的角色：');
  });

  it('requires an explicit confirmation for global switches and restarts', async () => {
    const { run, setGlobalEnabled, audits, roles, deps } = await harness(on, {}, ['root']);
    await promote(roles, 'other');
    const admin = actor({ user: 'root' });
    expect(await run(admin, '关闭 rss 全局')).toBe('全局停用 rss 会重启实例。确认请在 2 分钟内发送：功能 确认 123456');
    expect(setGlobalEnabled).not.toHaveBeenCalled();
    expect(await run(admin, '确认 000000')).toBe('没有待确认的操作，或确认码已过期。');
    expect(await run(actor({ user: 'other', standing: 'owner' }), '确认 123456')).toBe('没有待确认的操作，或确认码已过期。');
    // zhinjs/zhin#1250: the code is another sender's, refused as not theirs (silent in a group when installed);
    // a wrong code of the sender's own is the ordinary mistake.
    await expect(runFeatureChat({ tokens: ['确认', '123456'], actor: actor({ user: 'other' }), locale: 'zh-CN' }, deps))
      .rejects.toMatchObject({ reason: 'confirm-not-own' });
    await expect(runFeatureChat({ tokens: ['确认', '000000'], actor: admin, locale: 'zh-CN' }, deps))
      .rejects.toMatchObject({ reason: 'confirm-missing' });
    expect(await run(admin, '确认 123456')).toBe('已停用 rss（全局），实例正在重启。');
    expect(setGlobalEnabled).toHaveBeenCalledWith('rss', false);
    expect(audits.at(-1)).toMatchObject({ action: 'feature.chat:disable', target: 'global:', outcome: 'ok' });
    expect(await run(admin, '确认 123456')).toBe('没有待确认的操作，或确认码已过期。');
  });

  // #1250 第 74 批: the confirm subcommand takes every confirm word, Chinese or English alike.
  it.each(['confirm', '确定', 'OK', 'Yes!', 'Ｃｏｎｆｉｒｍ'])('confirms a global switch with %s', async word => {
    const { run, setGlobalEnabled } = await harness(on, {}, ['root']);
    const admin = actor({ user: 'root' });
    expect(await run(admin, '关闭 rss 全局')).toContain('功能 确认 123456');
    expect(await run(admin, `${word} 123456`)).toBe('已停用 rss（全局），实例正在重启。');
    expect(setGlobalEnabled).toHaveBeenCalledWith('rss', false);
  });

  it.each(['是', 'no', '取消'])('does not take %s for the confirm subcommand', async word => {
    const { run, setGlobalEnabled } = await harness(on, {}, ['root']);
    const admin = actor({ user: 'root' });
    await run(admin, '关闭 rss 全局');
    expect(await run(admin, `${word} 123456`)).toContain('用法');
    expect(setGlobalEnabled).not.toHaveBeenCalled();
  });
});

describe('in-chat role management (ADR 0056 §3)', () => {
  it('grants at or below the grantor role; owner only from an owner above', async () => {
    const { role, roles, audits } = await harness();
    await promote(roles);
    const groupAdmin = actor({ standing: 'owner' });
    expect(await role(groupAdmin, '授予 dave trusted')).toBe('已保存（会话层），立即生效。');
    expect(await role(groupAdmin, '授予 dave admin')).toBe('已保存（会话层），立即生效。');
    expect(roles.store.list().filter(entry => entry.userId === 'dave')).toMatchObject([{ level: 'conversation', key: 'qq/bot-1/group:100', adapter: 'qq', userId: 'dave', role: 'admin', grantedBy: 'chat:qq:u1' }]);
    expect(await role(groupAdmin, '授予 dave owner')).toBe('你在该范围的角色不足以授予或撤销 owner。');
    expect(await role(groupAdmin, '授予 erin admin 账号')).toBe('你在该范围的角色不足以授予或撤销 admin。');
    expect(audits.at(-1)).toMatchObject({ action: 'chat-roles.chat:grant', outcome: 'denied', target: 'endpoint:qq/bot-1' });
    // The stored endpoint owner may grant owner below the endpoint, not at it.
    const owner = actor({ user: 'boss' });
    expect(await role(owner, '授予 frank owner')).toBe('已保存（会话层），立即生效。');
    expect(await role(owner, '授予 frank owner 账号')).toBe(OWNER_DENIED);
    // A conversation owner cannot grant owner in its own conversation (needs an owner above).
    expect(await role(actor({ user: 'frank' }), '授予 gina owner')).toBe(OWNER_DENIED);
    expect(await role(actor({ user: 'frank' }), '授予 gina admin')).toBe('已保存（会话层），立即生效。');
    const tokens = featureChatTokens({ segments: [{ type: 'text', data: { text: '撤销 ' } }, { type: 'at', data: { user_id: 'dave' } }, { type: 'text', data: { text: ' admin' } }], args: [] });
    expect(tokens).toEqual(['撤销', { user: 'dave' }, 'admin']);
    // #1250: holding admin nowhere (a fresh harness), dave is refused for the permission before the change is weighed.
    expect(await executeRoleChat({ tokens, actor: actor({ user: 'dave' }), locale: 'zh-CN' }, (await harness()).deps)).toMatch(/^你在该范围没有 admin 角色/u);
    // dave is now a peer admin of the grantor: only a higher role or an admin above may revoke it.
    expect(await executeRoleChat({ tokens, actor: groupAdmin, locale: 'zh-CN' }, { ...(await harness()).deps, roles }))
      .toBe('对方在该范围已是 admin，与你同级；只有更高的角色或更高层的 admin 才能修改或撤销。');
    expect(await executeRoleChat({ tokens, actor: owner, locale: 'zh-CN' }, { ...(await harness()).deps, roles })).toBe('已保存（会话层），立即生效。');
    expect(roles.store.list().map(entry => entry.userId)).toEqual(['boss', 'u1', 'frank', 'gina']);
    // Revoking an owner needs an owner above.
    expect(await role(groupAdmin, '撤销 frank owner')).toBe('你在该范围的角色不足以授予或撤销 owner。');
    expect(await role(owner, '撤销 frank owner')).toBe('已保存（会话层），立即生效。');
    const listed = await role(groupAdmin, '列表');
    expect(listed).toContain('admin @ 会话 qq/bot-1/group:100：qq:gina（grant）');
    // Granted above the scopes the actor administers: role and level only, no identity.
    expect(listed).toContain('owner @ 账号 qq/bot-1：（上级授予，身份不显示）（grant）');
    expect(listed).not.toContain('qq:boss');
    expect(listed).not.toContain('standing=');
    expect(listed).toContain('你的角色：admin@会话 qq/bot-1/group:100');
  });

  it('never lets a lower grant overwrite a higher or peer role at the same scope (review: demote)', async () => {
    const { role, roles, audits } = await harness();
    const key = 'qq/bot-1/group:100';
    await roles.store.grant({ level: 'conversation', key, adapter: 'qq', userId: 'victim', role: 'owner' });
    await promote(roles, 'attacker');
    await promote(roles, 'peer');
    const attacker = actor({ user: 'attacker' });
    expect(await role(attacker, 'revoke victim owner')).toBe('你在该范围的角色不足以授予或撤销 owner。');
    expect(await role(attacker, 'grant victim trusted')).toBe('你在该范围的角色不足以授予或撤销 owner。');
    expect(roles.store.get('conversation', key, { adapter: 'qq', userId: 'victim' })?.role).toBe('owner');
    expect(await role(attacker, 'grant peer trusted')).toBe('对方在该范围已是 admin，与你同级；只有更高的角色或更高层的 admin 才能修改或撤销。');
    expect(await role(attacker, 'revoke peer admin')).toBe('对方在该范围已是 admin，与你同级；只有更高的角色或更高层的 admin 才能修改或撤销。');
    expect(roles.store.get('conversation', key, { adapter: 'qq', userId: 'peer' })?.role).toBe('admin');
    expect(audits.at(-1)).toMatchObject({ outcome: 'denied', detail: { role: 'admin', reason: 'peer' } });
    // Granting a new admin next to oneself is still fine, and so is re-granting the same role.
    expect(await role(attacker, 'grant newbie admin')).toBe('已保存（会话层），立即生效。');
    expect(await role(attacker, 'grant peer admin')).toBe('没有变化。');
    // The same role held at a higher level, or a higher role, may change a peer's grant.
    await roles.store.grant({ level: 'endpoint', key: 'qq/bot-1', adapter: 'qq', userId: 'boss2', role: 'admin' });
    expect(await role(actor({ user: 'boss2' }), 'grant peer trusted')).toBe('已保存（会话层），立即生效。');
    expect(await role(actor({ user: 'boss' }), 'grant victim admin')).toBe('已保存（会话层），立即生效。');
    expect(roles.store.get('conversation', key, { adapter: 'qq', userId: 'victim' })?.role).toBe('admin');
  });

  it('lists roles only for admins and hides identities granted above them', async () => {
    const { role, roles } = await harness({ ...on }, { 'qq/bot-1': 'boss' }, ['root']);
    await promote(roles);
    expect(await role(actor({ user: 'nobody' }), '列表')).toBe('查看角色列表需要本会话的 admin 角色。');
    const listed = await role(actor(), '列表');
    expect(listed).toContain('admin @ 会话 qq/bot-1/group:100：qq:u1（grant）');
    expect(listed).toContain('owner @ 全局 *：（上级授予，身份不显示）（grant）');
    expect(listed).not.toContain('qq:root');
    // A global owner sees everyone.
    expect(await role(actor({ user: 'root' }), '列表')).toContain('qq:boss');
  });

  it('refuses grants and revocations it cannot persist instead of answering saved', async () => {
    const { deps } = await harness();
    const database = { dialect: 'memory', started: true, models: new Map() } as never;
    const roles: InstanceChatRoleService = new ChatRoleService({ store: new ChatRoleStore({ database }) });
    await roles.store.seed([{ level: 'endpoint', key: 'qq/bot-1', adapter: 'qq', userId: 'boss', role: 'owner' }]);
    expect(roles.store.persistent).toBe(false);
    const reply = await executeRoleChat({ tokens: ['grant', 'dave', 'admin'], actor: actor({ user: 'boss' }), locale: 'zh-CN' }, { ...deps, roles });
    expect(reply).toBe('未保存：聊天角色需要关系型项目数据库（sqlite / mysql / pg），当前数据库不支持持久化。');
    await expect(roles.store.revoke({ level: 'endpoint', key: 'qq/bot-1', adapter: 'qq', userId: 'boss' })).rejects.toMatchObject({ code: 'chat-roles-unpersisted' });
    expect(roles.store.list()).toHaveLength(1);
  });

  it('resolves the actor from a message', () => {
    const resolved = featureChatActor(snapshot(), { conversation: { kind: 'group', id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } },
      sender: { id: 'u1', platform: { standing: 'owner' } } });
    expect(resolved).toEqual({ identity: { adapter: 'qq', userId: 'u1' }, conversationKey: 'qq/bot-1/group:100', endpointKey: 'qq/bot-1',
      kind: 'group', context: { conversationKey: 'qq/bot-1/group:100', platform: { standing: 'owner' } } });
    expect(featureChatActor(snapshot(), { conversation: { endpoint: { id: 'qq:bot-1' } }, sender: { id: 'u1' } })).toBeUndefined();
    // The sender's display name is kept for the override record; a name that only repeats the id is not.
    expect(featureChatActor(snapshot(), { conversation: { kind: 'group', id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } },
      sender: { id: 'u1', name: ' 小明 ' } })?.displayName).toBe('小明');
    expect(featureChatActor(snapshot(), { conversation: { kind: 'group', id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } },
      sender: { id: 'u1', name: 'u1' } })).not.toHaveProperty('displayName');
  });

  it('records who changed an override from chat and that it came from chat (#1250)', async () => {
    const { run, conversations, roles } = await harness();
    await promote(roles);
    expect(await run({ ...actor(), displayName: '小明' }, '关闭 repeater')).toBe('已保存（会话层），立即生效。');
    expect(conversations.get('repeater', 'qq/bot-1/group:100')).toMatchObject({ updatedBy: 'chat:qq:u1',
      operator: { source: 'chat', adapter: 'qq', userId: 'u1', displayName: '小明' } });
  });
});

describe('角色 授予 #<person id prefix> (ADR 0060 §7)', () => {
  it('grants one person by id prefix; below global only through an identity on the actor\'s adapter', async () => {
    const { role, roles } = await harness(on, {}, ['root']);
    await roles.store.grant({ level: 'adapter', key: 'tg', adapter: 'tg', userId: 'alice-tg', role: 'trusted' });
    const people = new ChatPeople({ store: roles.store });
    await people.merge({ into: { adapter: 'tg', userId: 'alice-tg' }, from: { adapter: 'qq', userId: 'alice' }, actor: 'user:op' });
    const id = roles.principalOf({ adapter: 'qq', userId: 'alice' }).id;
    const owner = actor({ user: 'root' });
    expect(await role(owner, `授予 #${id.slice(0, 9)} admin 全局`)).toBe('已保存（全局层），立即生效。');
    // The global grant reaches every identity of that person.
    expect(roles.roleAt({ adapter: 'tg', userId: 'alice-tg' }, 'tg/news/group:1')).toBe('admin');
    expect(roles.roleAt({ adapter: 'qq', userId: 'alice' }, 'qq/bot-1/group:100')).toBe('admin');
    // `cp_` may be omitted.
    expect(await role(owner, `撤销 #${id.slice(3, 9)} admin 全局`)).toBe('已保存（全局层），立即生效。');
    expect(roles.roleAt({ adapter: 'tg', userId: 'alice-tg' }, '')).toBeUndefined();
  });

  it('refuses unknown, too short, ambiguous prefixes and people without an identity on this adapter (negative)', async () => {
    const { role, roles } = await harness(on, {}, ['root']);
    const owner = actor({ user: 'root' });
    expect(await role(owner, '授予 #cp_zzzzzzz admin 全局')).toBe('没有 id 以 #cp_zzzzzzz 开头的人。');
    expect(await role(owner, '授予 #cp_a admin 全局')).toBe('没有 id 以 #cp_a 开头的人。');
    await roles.store.grant({ level: 'adapter', key: 'tg', adapter: 'tg', userId: 'only-tg', role: 'trusted' });
    const id = roles.principalOf({ adapter: 'tg', userId: 'only-tg' }).id;
    expect(await role(owner, `授予 #${id} admin 适配器`)).toBe('这个人在适配器 qq 上没有身份；低于全局的角色只对本适配器上的身份生效。');
    expect(roles.store.list().filter(entry => entry.role === 'admin')).toEqual([]);
    // An ambiguous prefix is refused, never resolved to one of the matches.
    await roles.store.exclusive(async () => {
      await roles.store.principals.createPrincipal({ id: `cp_abcd${'a'.repeat(22)}` });
      await roles.store.principals.createPrincipal({ id: `cp_abcd${'b'.repeat(22)}` });
    });
    expect(await role(owner, '授予 #cp_abcd admin 全局')).toBe('有多个人的 id 以 #cp_abcd 开头，请多写几位。');
    expect(roles.store.list().filter(entry => entry.role === 'admin')).toEqual([]);
  });
});

/**
 * zhinjs/zhin#1250 (`self-service-unknown-conversation-opaque`): in the Console Sandbox「测试群」,
 * `功能` / `角色` answered only 「无法识别当前会话。」 and the outcome read `command_replied | executed`.
 * Root cause: since the Sandbox speaks as a typed sender only as a simulated, role-less id (`~sim:<id>`,
 * ADR 0060 P3), `chatRoleMessageContext` rejected that sender id and the commands collapsed every
 * reason into one sentence. Each reason is now named, and the outcome is `refused` with it.
 */
describe('Sandbox group conversation (#1250 self-service-unknown-conversation-opaque)', () => {
  /** A Sandbox group message as the inbound runtime hands it to commands. */
  const sandboxGroup = (sender: unknown, extra: Record<string, unknown> = {}) => ({
    conversation: { kind: 'group', id: '测试群', endpoint: { id: 'qq:bot-1', adapter: 'qq' } }, ...(sender === undefined ? {} : { sender }), ...extra,
  });

  it('names why no actor resolves instead of one opaque sentence', () => {
    expect(resolveFeatureChatActor(snapshot(), sandboxGroup({ id: '~sim:dev-user', name: '测试用户' }))).toEqual({ ok: false, reason: 'simulated-sender' });
    expect(resolveFeatureChatActor(snapshot(), sandboxGroup(undefined))).toEqual({ ok: false, reason: 'no-sender' });
    expect(resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'bad\u0000id' }))).toEqual({ ok: false, reason: 'invalid-sender' });
    expect(resolveFeatureChatActor(snapshot(), { sender: { id: 'u1' } })).toEqual({ ok: false, reason: 'no-conversation' });
    // A conversation the adapter reports without a usable kind resolves only to the endpoint.
    expect(resolveFeatureChatActor(snapshot(), { conversation: { kind: 'thread', id: 'x', endpoint: { id: 'qq:bot-1' } }, sender: { id: 'u1' } }))
      .toEqual({ ok: false, reason: 'unkeyed-conversation' });
    // The Sandbox speaking as the linked chat identity resolves.
    const resolved = resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'sandbox-user' }));
    expect(resolved).toMatchObject({ ok: true, actor: { identity: { adapter: 'qq', userId: 'sandbox-user' }, conversationKey: 'qq/bot-1/group:测试群' } });
  });

  it('refuses 功能 / 角色 / 绑定 / 认领 from a clicked quick reply, not from a framework menu button', () => {
    const action = { type: 'action', data: { id: 'reply-1', payload: '/role' } };
    const click = resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'boss' }, { segments: [action, { type: 'text', data: { text: '/role' } }] }));
    expect(click).toEqual({ ok: false, reason: 'quick-reply' });
    expect(featureChatActorFailureText('quick-reply', 'zh-CN')).toContain('请手动输入');
    expect(resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'boss' }, { segments: [action] }))).toMatchObject({ ok: true });
  });

  it('replies to 功能 / 角色 from a simulated sender with the reason and the next step, and refuses with that reason', async () => {
    const { deps } = await harness();
    const reason = resolveFeatureChatActor(snapshot(), sandboxGroup({ id: '~sim:dev-user' }));
    expect(reason.ok).toBe(false);
    const actor = reason.ok ? reason.actor : reason.reason;
    const text = await executeFeatureChat({ tokens: [], actor, locale: 'zh-CN' }, deps);
    expect(text).toContain('模拟身份');
    expect(text).toContain('以我的身份发言');
    expect(text).not.toBe('无法识别当前会话。');
    expect(await executeRoleChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).toBe(text);
    // The installed commands throw the refusal: the reply is the same, the outcome reason is `simulated-sender`.
    await expect(runFeatureChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).rejects.toMatchObject({ reason: 'simulated-sender', message: text });
    await expect(runRoleChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).rejects.toBeInstanceOf(FeatureChatRefusal);
    expect(featureChatActorFailureText('unkeyed-conversation', 'zh-CN')).toContain('适配器没有提供可用的会话类型或会话 id');
    expect(featureChatActorFailureText('unkeyed-conversation', 'zh-CN')).toContain('账号与会话');
  });

  it('lists features and roles for an admin speaking as the linked identity, on a bare 功能 / 角色', async () => {
    const { deps, roles } = await harness();
    await promote(roles, 'sandbox-user', 'qq/bot-1/group:测试群');
    const resolved = resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'sandbox-user' }));
    const actor = resolved.ok ? resolved.actor : undefined;
    expect(await runFeatureChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).toMatch(/^本会话功能状态：/u);
    expect(await runRoleChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).toMatch(/^本会话生效的聊天角色：/u);
  });

  it('refuses a non-admin with not-admin and a usage error with usage', async () => {
    const { deps } = await harness();
    const resolved = resolveFeatureChatActor(snapshot(), sandboxGroup({ id: 'sandbox-user' }));
    const actor = resolved.ok ? resolved.actor : undefined;
    await expect(runFeatureChat({ tokens: [], actor, locale: 'zh-CN' }, deps)).rejects.toMatchObject({ reason: 'not-admin' });
    await expect(runRoleChat({ tokens: ['列表'], actor, locale: 'zh-CN' }, deps)).rejects.toMatchObject({ reason: 'not-admin' });
    // #1250: holding admin nowhere is refused before the arguments are read (like `功能`).
    await expect(runRoleChat({ tokens: ['nonsense'], actor, locale: 'zh-CN' }, deps)).rejects.toMatchObject({ reason: 'not-admin' });
    const boss = resolveFeatureChatActor(snapshot(), { conversation: { kind: 'group', id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } }, sender: { id: 'boss' } } as never);
    await expect(runRoleChat({ tokens: ['nonsense'], actor: boss.ok ? boss.actor : undefined, locale: 'zh-CN' }, deps)).rejects.toMatchObject({ reason: 'usage' });
    // Turned off: the reply says so and the outcome reason is `self-service-disabled`.
    await expect(runFeatureChat({ tokens: [], actor, locale: 'zh-CN' }, { ...deps, config: DEFAULT_FEATURE_SELF_SERVICE }))
      .rejects.toMatchObject({ reason: 'self-service-disabled' });
  });

  it('gives 认领 / 绑定 the same reasons (their own wording for a simulated sender)', async () => {
    const claim = new ChatOwnerClaim({ roles: new ChatRoleService({ store: new ChatRoleStore() }), logger: { info() {}, warn() {} },
      code: () => 'AAAA2222', now: () => 1, pid: 1 });
    await claim.refresh();
    expect(await executeOwnerClaim({ code: 'AAAA2222', actor: 'simulated-sender', adapterKind: 'platform', locale: 'zh-CN' }, claim)).toContain('不接受认领');
    expect(await executeOwnerClaim({ code: 'AAAA2222', actor: 'no-sender', adapterKind: 'platform', locale: 'zh-CN' }, claim))
      .toBe(featureChatActorFailureText('no-sender', 'zh-CN'));
    await claim.dispose();
    const codes = { redeem: vi.fn() } as never;
    expect(await executeIdentityBind({ code: 'X', actor: 'unknown-endpoint', adapterKind: 'platform', locale: 'zh-CN' }, codes))
      .toBe(featureChatActorFailureText('unknown-endpoint', 'zh-CN'));
    expect(await executeIdentityBind({ code: 'X', actor: 'simulated-sender', adapterKind: 'platform', locale: 'zh-CN' }, codes)).toContain('不接受绑定');
  });
});

// #1250: usage hints and follow-ups name the installed command the way this conversation sends it.
describe('command spellings carry the real prefix', () => {
  async function installed(globalOwners: string[] = []) {
    const { deps } = await harness(on, { 'qq/bot-1': 'boss' }, globalOwners, new FeatureOverrideStore(), 20);
    const slots: CapabilitySlot<CommandDefinition>[] = [];
    const context = {
      hasFeature: () => true,
      addFeature: (feature: string, localName: string, definition: CommandDefinition) => {
        slots.push(createCapabilitySlot({ owner: root, feature, localName, source: `/project/${localName}.ts`, definition }) as CapabilitySlot<CommandDefinition>);
      },
    };
    installFeatureSelfService({ ...deps, snapshots: deps.context.snapshots } as never)(context as never);
    installChatIdentityBind({ codes: { redeem: vi.fn() } as never, snapshots: deps.context.snapshots as never })(context as never);
    const state = { ...current, capabilities: new Map(slots.map(slot => [slot.id, slot])),
      resources: new Map([[root, new Map()]]) } as unknown as RuntimeSnapshot;
    const index = new CommandIndex(slots, state, {});
    const group = { conversation: { kind: 'group' as const, id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } }, sender: { id: 'boss' } };
    const dm = { conversation: { kind: 'private' as const, id: 'boss', endpoint: { id: 'qq:bot-1', adapter: 'qq' } }, sender: { id: 'boss' } };
    const say = async (input: string, prefix: string, source: object = group, locale: 'zh-CN' | 'en' = 'zh-CN') =>
      (await index.dispatch({ input, source: { ...source, locale }, commandPrefix: prefix })).value as string;
    /** Dispatches with a recording outcome ledger (the inbound message's own, in production). */
    const send = async (input: string, sender: string, kind: 'group' | 'private') => {
      const outcomes: { outcome: string; reason?: string; reply?: string }[] = [];
      const sink = { report: (candidate: never) => { outcomes.push(candidate); return true; }, enter() {} };
      const source = { conversation: { kind, id: kind === 'group' ? '100' : sender, endpoint: { id: 'qq:bot-1', adapter: 'qq' } },
        sender: { id: sender }, locale: 'zh-CN', [inboundOutcomeSink]: () => sink };
      const result = await index.dispatch({ input, source, commandPrefix: '' });
      return { value: result.value as string | undefined, refused: (result as { refused?: boolean }).refused === true, outcomes };
    };
    return { say, dm, send, deps };
  }

  it('stays silent to a sender without the permission in a group and explains in a private chat (#1250)', async () => {
    const { send } = await installed();
    const cases = [['功能 关闭 rss', 'not-admin'], ['功能', 'not-admin'], ['角色 列表', 'not-admin'], ['角色 授予 u9 admin 账号', 'not-admin'],
      // Malformed `角色` from a sender holding admin nowhere: refused for the permission first, not the format.
      ['角色 授予', 'not-admin'], ['角色 乱写', 'not-admin'], ['角色 授予 #不存在 admin', 'not-admin'], ['角色 授予 #cp_zzzzzz admin', 'not-admin']] as const;
    for (const [text, reason] of cases) {
      const quiet = await send(text, 'stranger', 'group');
      expect(quiet.value).toBeUndefined();
      expect(quiet.outcomes).toEqual([expect.objectContaining({ outcome: 'permission_denied', reason, reply: 'no', stage: 'command' })]);
      const dm = await send(text, 'stranger', 'private');
      expect(dm.value).toContain('admin');
      expect(dm.outcomes).toEqual([expect.objectContaining({ outcome: 'permission_denied', reason, reply: 'yes' })]);
    }
  });

  it('keeps answering the mistakes of a sender who holds the permission in a group (#1250)', async () => {
    const { send } = await installed();
    const usage = await send('功能 乱写', 'boss', 'group');
    expect(usage.value).toMatch(/^用法：/u);
    expect(usage.refused).toBe(true);
    expect(usage.outcomes).toEqual([]);
    const expired = await send('功能 确认 999999', 'boss', 'group');
    expect(expired.value).toBe('没有待确认的操作，或确认码已过期。');
    // An admin's malformed `角色` is still answered with the format problem.
    for (const text of ['角色 乱写', '角色 授予', '角色 授予 #cp_zzzzzz admin']) {
      const mistake = await send(text, 'boss', 'group');
      expect(mistake.value).toBeTruthy();
      expect(mistake.value).not.toContain('没有 admin');
      expect(mistake.refused).toBe(true);
      expect(mistake.outcomes).toEqual([]);
    }
    // Granting owner needs an owner above: a role refusal, silent in the group.
    const above = await send('角色 授予 u9 owner 账号', 'boss', 'group');
    expect(above.value).toBeUndefined();
    expect(above.outcomes).toEqual([expect.objectContaining({ outcome: 'permission_denied', reason: 'owner-denied', reply: 'no' })]);
  });

  it('confirming another sender\'s global switch: told to a global admin, silent to anyone else in a group (#1250)', async () => {
    const { send } = await installed(['root', 'root2']);
    expect((await send('功能 关闭 rss 全局', 'root', 'group')).value).toContain('功能 确认 123456');
    // Another global admin could make the change: a mistake of someone authorized, answered (reason kept).
    const peer = await send('功能 确认 123456', 'root2', 'group');
    expect(peer.value).toBe('没有待确认的操作，或确认码已过期。');
    expect(peer.outcomes).toEqual([expect.objectContaining({ outcome: 'permission_denied', reason: 'confirm-not-own', reply: 'yes' })]);
    // An admin below global could not: silent in the group.
    const below = await send('功能 确认 123456', 'boss', 'group');
    expect(below.value).toBeUndefined();
    expect(below.outcomes).toEqual([expect.objectContaining({ outcome: 'permission_denied', reason: 'confirm-not-own', reply: 'no' })]);
  });

  const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');

  for (const prefix of ['', '#', '/']) {
    it(`prefix ${JSON.stringify(prefix)}: 绑定 / 功能 / 角色 usage and follow-ups`, async () => {
      const { say, dm } = await installed();
      // The command's Chinese display name (`preferredAliasI18n`), as the Chinese command menu lists it.
      expect(await say('绑定', prefix, dm)).toBe(`用法：${prefix}绑定 <绑定码>（在 Console「把聊天身份绑定到我」获取，只接受私聊）`);
      expect(await say('功能 乱写', prefix)).toMatch(new RegExp(`^用法：${escape(prefix)}功能 列表 \\[页码\\] \\| 开启`, 'u'));
      const first = await say('功能 列表', prefix);
      expect(first).toContain(`下一页：${prefix}功能 列表 2`);
      // Sent back as hinted, the follow-up is the same command (the dispatcher strips the same prefix).
      const hinted = first.split('\n').find(line => line.startsWith('下一页：'))!.slice('下一页：'.length);
      expect(hinted.startsWith(prefix)).toBe(true);
      expect(await say(hinted.slice(prefix.length), prefix)).toContain('第 2/2 页');
      expect(await say('功能 列表 9', prefix)).toBe(`页码超出范围：共 2 页。请使用「${prefix}功能 列表 <页码>」。`);
      expect(await say('角色 乱写', prefix)).toMatch(new RegExp(`^用法：${escape(prefix)}角色 列表 \\|`, 'u'));
    });
  }

  it('English: bind / feature usage with the prefix', async () => {
    const { say, dm } = await installed();
    expect(await say('bind', '!', dm, 'en')).toBe('Usage: !bind <code> (get it from the Console, "Bind my chat identity"; private chat only)');
    expect(await say('feature nonsense', '!', group(), 'en')).toMatch(/^Usage: !feature list \[page\] \| enable/u);
    expect(await say('feature list', '!', group(), 'en')).toContain('Next page: !feature list 2');
  });

  function group() {
    return { conversation: { kind: 'group' as const, id: '100', endpoint: { id: 'qq:bot-1', adapter: 'qq' } }, sender: { id: 'boss' } };
  }
});

describe('#1250 roles on the Sandbox in chat', () => {
  const sandboxPlugin = childPluginId(root, 'sandbox');
  /** The harness snapshot plus a local simulation adapter `sandbox` (`runtime.sandbox`). */
  function withSandbox(deps: { context: { snapshots: unknown } }) {
    const base = current;
    const index = {
      $projection: 'zhin.adapter-index/1',
      describe: () => [{ id: 'sandbox-slot', owner: sandboxPlugin }],
      capabilityProfile: () => ({ default: { runtime: { sandbox: true } } }),
    };
    const snap = { ...base, tree: new Map([...base.tree, [sandboxPlugin, { id: sandboxPlugin, instanceKey: 'sandbox', packageName: '@x/sandbox',
      packageRoot: '/x/sandbox', parent: root, children: [] }]]), projections: new Map([...base.projections, [featureId('zhin.adapter'), { ...base.projections.get(featureId('zhin.adapter')) as object, ...index }]]) };
    (deps.context as { snapshots: unknown }).snapshots = { acquire: () => ({ value: snap, release() {} }) };
  }
  const sandboxActor = (user: string, kind: 'private' | 'group' = 'group') => ({
    identity: { adapter: 'sandbox', userId: user }, conversationKey: `sandbox/sim/${kind}:r`, endpointKey: 'sandbox/sim', kind,
    context: { conversationKey: `sandbox/sim/${kind}:r` },
  }) as never;

  it('refuses a grant to a typed Sandbox sender id, allows the Console Sandbox identity', async () => {
    const { role, roles, deps } = await harness();
    withSandbox(deps as never);
    const people = new ChatPeople({ store: roles.store });
    await people.ensureSimulatedIdentities({ consoleUserId: 'u1', aliases: ['sandbox'], canManageGlobal: true });
    await people.ensureSimulatedIdentities({ consoleUserId: 'u2', aliases: ['sandbox'], canManageGlobal: true });
    await roles.store.grant({ level: 'global', key: '', adapter: 'sandbox', userId: 'console-u1', role: 'owner' });
    const refused = await role(sandboxActor('console-u1'), '授予 sandbox-user admin 全局');
    expect(refused).toContain('不能把角色授予模拟发送者 sandbox:sandbox-user');
    expect(refused).toContain('以我的聊天身份发言');
    expect(roles.store.list().some(entry => entry.userId === 'sandbox-user')).toBe(false);
    expect(await role(sandboxActor('console-u1'), '授予 console-u2 admin 全局')).toContain('已保存');
  });

  it('the no-owner hint on the Sandbox points at 「以我的聊天身份发言」, not at the claim', async () => {
    const { role, roles, deps } = await harness({ ...on }, {});
    withSandbox(deps as never);
    // An owner only on a typed Sandbox id does not count as an owner.
    await roles.store.grant({ level: 'global', key: '', adapter: 'sandbox', userId: 'sandbox-user', role: 'owner' });
    const reply = await role(sandboxActor('console-u9', 'private'), '授予 someone admin');
    expect(reply).toContain('以我的聊天身份发言');
    expect(reply).not.toContain('认领 <码>');
  });
});

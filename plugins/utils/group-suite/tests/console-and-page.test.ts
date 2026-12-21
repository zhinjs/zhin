import { describe, expect, it } from 'vitest';
import { PluginStateStore, type PersistentStatePort, type StateRecord } from 'zhin.js';
import {
  addKeyword,
  createGroupSuiteConsoleRpc,
  createGroupSuiteRuntime,
  doCheckin,
  flushStatsBuffer,
  GROUP_SUITE_READ_PERMISSION,
  GROUP_SUITE_WRITE_PERMISSION,
  groupSuiteRuntimeToken,
  keywordStore,
  recordMessage,
  resolveGroupSuiteConfig,
  teachAdd,
  type GroupSuiteConsoleStatus,
} from '../src/index.js';
import { conversationKey } from '../src/conversation-scope.js';
import { createInMemoryGroupSuiteDb, type GroupSuiteModel } from '../src/memory-store.js';
import Page, { meta } from '../pages/index/index.ts';

function memoryStatePort(): PersistentStatePort {
  const rows = new Map<string, StateRecord>();
  let revision = 0;
  const id = (owner: unknown, scope: unknown, key: string) => JSON.stringify([owner, scope, key]);
  return {
    async read(owner, scope, key) { return rows.get(id(owner, scope, key)); },
    async compareExchange(owner, scope, key, expected, value, expiresAt) {
      const at = id(owner, scope, key);
      if (rows.get(at)?.revision !== expected) return false;
      if (value === undefined) rows.delete(at);
      else rows.set(at, { revision: String(++revision), value, expiresAt });
      return true;
    },
  };
}

const groupInput = {
  sender: { id: 'u1', name: 'Alice' },
  conversation: { kind: 'group' as const, id: 'g1', endpoint: { id: 'bot', adapter: 'test' } },
  content: '',
  metadata: { type: 'group', senderName: 'Alice' },
};

describe('@zhin.js/plugin-group-suite Console RPC & Declarative Page', () => {
  it('exports declarative page metadata and component', () => {
    expect(meta.title).toBe('群管套件');
    expect(meta.titleI18n).toEqual({ en: 'Group Suite' });
    expect(meta.icon).toBe('Users');
    expect(meta.order).toBe(54);
    expect(meta.requiredPermissions).toEqual([GROUP_SUITE_READ_PERMISSION]);
    expect(typeof Page).toBe('function');
  });

  it('returns status with topCheckins and keywords from runtime', async () => {
    const db = createInMemoryGroupSuiteDb();
    const runtime = createGroupSuiteRuntime(db);
    const config = resolveGroupSuiteConfig({});

    await doCheckin(groupInput, config, runtime);
    await teachAdd(groupInput, config, '早安 早上好！', false, runtime);
    addKeyword('你好', '欢迎光临', keywordStore(groupInput, runtime));
    recordMessage(groupInput, runtime);
    recordMessage(groupInput, runtime);
    await flushStatsBuffer(runtime);

    const rpc = createGroupSuiteConsoleRpc();
    const statusMethod = rpc.methods.get('status');
    expect(statusMethod).toBeDefined();
    expect(statusMethod?.page).toBe('index');
    expect(statusMethod?.requiredPermissions).toEqual([GROUP_SUITE_READ_PERMISSION]);

    const status = (await statusMethod!.handler(
      {},
      {
        signal: new AbortController().signal,
        runtime: {
          owner: 'root/group-suite' as never,
          generation: 1,
          operator: true,
          project: () => undefined,
          use: <T>(token: unknown): T => (token === groupSuiteRuntimeToken ? (runtime as T) : (undefined as T)),
        } as never,
      },
    )) as unknown as GroupSuiteConsoleStatus;

    expect(status.checkinCount).toBe(1);
    // teach-list and keyword-list scopes, counted separately and summed (#1250).
    expect(status.teachCount).toBe(1);
    expect(status.keywordCount).toBe(1);
    expect(status.qaCount).toBe(2);
    expect(status.dailyStatsCount).toBe(1);
    expect(status.totalMessages).toBe(2);
    expect(status.dailyStats[0]).toMatchObject({ userId: 'u1', userName: 'Alice', count: 2 });
    expect(status.topCheckins[0]).toMatchObject({ userId: 'u1', userName: 'Alice', user: 'Alice' });
    expect(status.keywords.map((k) => k.kind).sort()).toEqual(['keyword', 'teach']);
    expect(status.topCheckins).toHaveLength(1);
    expect(status.topCheckins[0]?.userId).toBe('u1');
    expect(status.topCheckins[0]?.totalDays).toBe(1);
    expect(status.topCheckins[0]?.points).toBeGreaterThanOrEqual(10);
    expect(status.keywords).toHaveLength(2);
    expect(status.keywords.map((k) => k.keyword)).toEqual(expect.arrayContaining(['早安', '你好']));

    // Add and remove rules via Console RPC
    const addRule = rpc.methods.get('add-rule')!;
    const removeRule = rpc.methods.get('remove-rule')!;
    expect(addRule.requiredPermissions).toEqual([GROUP_SUITE_WRITE_PERMISSION]);
    expect(removeRule.requiredPermissions).toEqual([GROUP_SUITE_WRITE_PERMISSION]);
    const runtimeCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root/group-suite' as never,
        generation: 1,
        operator: true,
        project: () => undefined,
        use: <T>(token: unknown): T => (token === groupSuiteRuntimeToken ? (runtime as T) : (undefined as T)),
      } as never,
    };
    await addRule.handler(
      {
        kind: 'teach',
        conversation: JSON.stringify(groupInput.conversation),
        keyword: '晚安',
        reply: '好梦！',
      },
      runtimeCall,
    );

    // Without Database Host state service (and ephemeralKeywords=false), adding a keyword rejects as unavailable.
    await expect(addRule.handler(
      {
        kind: 'keyword',
        conversation: JSON.stringify(groupInput.conversation),
        keyword: '规则',
        reply: '文明发言',
      },
      runtimeCall,
    )).rejects.toMatchObject({ code: 'unavailable' });

    const afterTeachAdd = (await statusMethod!.handler({}, runtimeCall)) as unknown as GroupSuiteConsoleStatus;
    expect(afterTeachAdd.teachCount).toBe(2);
    expect(afterTeachAdd.keywordCount).toBe(1);

    const addedTeach = afterTeachAdd.keywords.find(k => k.kind === 'teach' && k.keyword === '晚安')!;
    expect(addedTeach.id).toBe(`teach::${addedTeach.groupId}::晚安`);

    // update-rule changes the reply in place, for Q&A and (ephemeral) keyword rules alike.
    const updateRule = rpc.methods.get('updateRule')!;
    expect(updateRule.requiredPermissions).toEqual([GROUP_SUITE_WRITE_PERMISSION]);
    await updateRule.handler({ kind: 'teach', groupId: addedTeach.groupId, keyword: '晚安', reply: '晚安，明天见' }, runtimeCall);
    await updateRule.handler({ kind: 'keyword', groupId: conversationKey(groupInput.conversation), keyword: '你好', reply: '你好呀' }, runtimeCall);
    const afterUpdate = (await statusMethod!.handler({}, runtimeCall)) as unknown as GroupSuiteConsoleStatus;
    expect(afterUpdate.keywords.find(k => k.keyword === '晚安')?.reply).toBe('晚安，明天见');
    expect(afterUpdate.keywords.find(k => k.keyword === '你好')?.reply).toBe('你好呀');
    expect(afterUpdate.qaCount).toBe(3);
    // A regex rule sharing the question text with a plain rule is edited on its own.
    await teachAdd(groupInput, { ...config, teachAllowRegex: true }, '晚安 正则晚安', true, runtime);
    await updateRule.handler({ kind: 'teach', groupId: addedTeach.groupId, keyword: '晚安', regex: true, reply: '正则改过' }, runtimeCall);
    const twoNights = ((await statusMethod!.handler({}, runtimeCall)) as unknown as GroupSuiteConsoleStatus).keywords.filter(k => k.keyword === '晚安');
    expect(twoNights.map(k => [k.id.endsWith('::regex'), k.reply]).sort()).toEqual([[false, '晚安，明天见'], [true, '正则改过']]);
    await expect(updateRule.handler({ kind: 'teach', groupId: addedTeach.groupId, keyword: '不存在', reply: 'x' }, runtimeCall))
      .rejects.toMatchObject({ code: 'not_found' });
    await expect(updateRule.handler({ kind: 'teach', groupId: addedTeach.groupId, keyword: '晚安', reply: ' ' }, runtimeCall))
      .rejects.toMatchObject({ code: 'invalid_input' });

    // Empty groupId must be rejected by remove-rule.
    await expect(removeRule.handler({ kind: 'teach', groupId: '', keyword: '晚安' }, runtimeCall))
      .rejects.toMatchObject({ code: 'invalid_input' });
    await expect(removeRule.handler({ kind: 'keyword', groupId: '  ', keyword: '你好' }, runtimeCall))
      .rejects.toMatchObject({ code: 'invalid_input' });

    expect((await removeRule.handler({ kind: 'teach', groupId: addedTeach.groupId, keyword: '晚安' }, runtimeCall)) as { ok: boolean }).toMatchObject({ ok: true });
    expect((await removeRule.handler({ kind: 'keyword', groupId: conversationKey(groupInput.conversation), keyword: '你好' }, runtimeCall)) as { ok: boolean }).toMatchObject({ ok: true });
    const afterRemove = (await statusMethod!.handler({}, runtimeCall)) as unknown as GroupSuiteConsoleStatus;
    expect(afterRemove.teachCount).toBe(1);
    expect(afterRemove.keywordCount).toBe(0);
  });

  it('honors ephemeralKeywords=true even when Database Host state exists, and enforces teachMaxPerGroup', async () => {
    const db = createInMemoryGroupSuiteDb();
    const runtime = createGroupSuiteRuntime(db);
    const state = new PluginStateStore('root/group-suite' as never, memoryStatePort());
    const rpc = createGroupSuiteConsoleRpc(runtime, {
      keywordState: () => state,
      config: { ephemeralKeywords: true, teachMaxPerGroup: 1 },
    });
    const addRule = rpc.methods.get('add-rule')!;
    const removeRule = rpc.methods.get('remove-rule')!;
    const statusMethod = rpc.methods.get('status')!;
    const convJson = JSON.stringify(groupInput.conversation);
    const convKey = conversationKey(groupInput.conversation);

    // Ephemeral keyword add writes to runtime.keywords rather than persistent state.
    await addRule.handler({ kind: 'keyword', conversation: convJson, keyword: '规则', reply: '文明发言' }, { signal: new AbortController().signal });
    expect(runtime.keywords.get(convKey)?.get('规则')).toBe('文明发言');
    expect(await state.forConversation(groupInput.conversation).get('keywords')).toBeUndefined();

    const status = await statusMethod.handler({}, { signal: new AbortController().signal }) as unknown as GroupSuiteConsoleStatus;
    expect(status.keywords.find(k => k.keyword === '规则')?.id).toBe(`keyword::${convKey}::规则`);

    await removeRule.handler({ kind: 'keyword', groupId: convKey, keyword: '规则' }, { signal: new AbortController().signal });
    expect(runtime.keywords.get(convKey)?.has('规则')).toBe(false);

    // Enforce teachMaxPerGroup before inserting new teach rule, while allowing updates to an existing question.
    await addRule.handler({ kind: 'teach', conversation: convJson, keyword: '早安', reply: '早上好' }, { signal: new AbortController().signal });
    await addRule.handler({ kind: 'teach', conversation: convJson, keyword: '早安', reply: '早安呀' }, { signal: new AbortController().signal });
    await expect(addRule.handler({ kind: 'teach', conversation: convJson, keyword: '午安', reply: '中午好' }, { signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('keywords table uses unique rowKey id in page spec', () => {
    const spec = (Page as unknown as { spec: { sections: { id?: string; rowKey?: string }[] } }).spec;
    expect(spec.sections.find(s => s.id === 'keywords')?.rowKey).toBe('id');
  });

  it('supports legacy table aliases (group_checkin / group_keywords) and handles query errors gracefully', async () => {
    const checkinRows = [
      { user_id: 'u2', group_id: 'g2', total_days: 5, streak_days: 3, points: 80, last_date: '2026-11-06' },
      { user_id: 'u1', group_id: 'g2', total_days: 10, streak_days: 10, points: 200, last_date: '2026-11-06' },
    ];
    const keywordRows = [
      { group_id: 'g2', keyword: 'help', reply: 'Here is help', creator_id: 'admin' },
    ];

    const customModels = new Map<string, GroupSuiteModel>([
      [
        'group_checkin',
        {
          select: () => ({
            where: async () => checkinRows,
            then: (onfulfilled, onrejected) => Promise.resolve(checkinRows).then(onfulfilled, onrejected),
          }),
          insert: async () => ({}),
          delete: () => ({ where: async () => undefined }),
          update: () => ({ where: async () => undefined }),
        },
      ],
      [
        'group_keywords',
        {
          select: () => ({
            where: async () => keywordRows,
            then: (onfulfilled, onrejected) => Promise.resolve(keywordRows).then(onfulfilled, onrejected),
          }),
          insert: async () => ({}),
          delete: () => ({ where: async () => undefined }),
          update: () => ({ where: async () => undefined }),
        },
      ],
      [
        'group_daily_stats',
        {
          select: () => ({
            where: async () => {
              throw new Error('stats query failed');
            },
            then: (_onfulfilled, onrejected) => Promise.reject(new Error('stats query failed')).then(undefined, onrejected),
          }),
          insert: async () => ({}),
          delete: () => ({ where: async () => undefined }),
          update: () => ({ where: async () => undefined }),
        },
      ],
    ]);

    const runtime = createGroupSuiteRuntime({
      models: {
        get: (name: string) => customModels.get(name),
      },
    });
    const rpc = createGroupSuiteConsoleRpc(runtime);
    const status = (await rpc.methods.get('status')!.handler(
      {},
      { signal: new AbortController().signal },
    )) as unknown as GroupSuiteConsoleStatus;

    expect(status.checkinCount).toBe(2);
    expect(status.topCheckins[0]?.userId).toBe('u1');
    expect(status.topCheckins[0]?.points).toBe(200);
    expect(status.keywordCount).toBe(1);
    expect(status.teachCount).toBe(0);
    expect(status.qaCount).toBe(1);
    expect(status.topCheckins[0]?.user).toBe('u1');
    expect(status.keywords[0]).toEqual({
      id: 'keyword::g2::help',
      kind: 'keyword',
      groupId: 'g2',
      keyword: 'help',
      reply: 'Here is help',
      creatorId: 'admin',
      creator: 'admin',
    });
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { ProviderBudgetError, type InferenceMeterCall } from '@zhin.js/ai/provider';
import { resolveAiBudget, type AiBudgetConfig } from '../../src/spend/config.js';
import { AI_SPEND_TABLE, dayOf, SpendLedger } from '../../src/spend/ledger.js';
import { conversationSpendTarget, runWithSpendTarget, spendCustomerOf, subjectSpendTarget } from '../../src/spend/target.js';
import { estimateInput } from '../../src/spend/pricing.js';

const NOW = Date.parse('2026-12-20T04:00:00Z');
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const base: AiBudgetConfig = {
  timeZone: 'Asia/Shanghai',
  prices: { m: { input: 1_000, output: 1_000, cacheRead: 100 } },
  customers: [
    { id: 'tea', name: '奶茶店', accounts: ['icqq:10001'], maxCost: 10 },
    { id: 'gym', conversations: ['icqq:group:20002'] },
  ],
};
async function ledgerOn(filename: string, budget: AiBudgetConfig, clock = { now: NOW }) {
  const database = createDatabaseHost({ dialect: 'sqlite', filename } as never);
  const ledger = new SpendLedger({ database, now: () => clock.now });
  await database.start();
  cleanups.push(() => database.stop());
  await ledger.configure(resolveAiBudget(budget));
  return { ledger, database, clock };
}
function file(): string {
  const directory = mkdtempSync(join(tmpdir(), 'zhin-spend-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'spend.db');
}
function call(options: { account?: string; group?: string; model?: string; personal?: boolean; maxOutputTokens?: number; text?: string } = {}): InferenceMeterCall {
  const { account = '10001', group = '1', model = 'm' } = options;
  return {
    context: { rootId: 'r', hostOwnerId: 'host', ownerId: 'host', operationId: 'o',
      sceneKey: JSON.stringify(['r', 'icqq', account, 'icqq', 'capability', 'group', group, null, null, null]) },
    binding: { graphRevision: 1, service: { id: 's', label: 'DeepSeek', driver: { id: 'deepseek' } },
      account: { ownerId: options.personal ? 'someone' : 'host' }, profile: { parameters: { maxOutputTokens: options.maxOutputTokens ?? 1_000 } }, model: { id: model } } as never,
    request: { kind: 'language', request: { context: { systemPrompt: options.text ?? '', messages: [] } } },
  };
}
const answered = (input: number, output: number, cacheRead = 0) =>
  ({ kind: 'answered' as const, usage: { input, output, cacheRead, cacheWrite: 0 } });

describe('SpendLedger', () => {
  it('splits the spend by customer and prices cached input', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    await (await ledger.begin(call()))!.settle(answered(1_000, 500, 600));
    await (await ledger.begin(call({ account: '10001', group: '20002' })))!.settle(answered(1_000, 0));
    await (await ledger.begin(call({ account: '9', group: '7' })))!.settle(answered(2_000, 0));
    const report = await ledger.report();
    expect(report.range).toEqual({ from: '2026-12-01', to: '2026-12-20' });
    expect(report.customers).toMatchObject([
      { id: 'gym', cost: 1, tokens: 1_000 }, // the chat wins over the account
      { id: 'tea', name: '奶茶店', cost: 0.96, tokens: 1_500, cacheReadTokens: 600, calls: 1, current: { cost: 0.96, maxCost: 10 }, models: [{ service: 'DeepSeek', model: 'm', cost: 0.96 }] },
    ]);
    expect(report.unassigned).toMatchObject({ cost: 2, sources: [{ source: 'icqq:group:7', cost: 2 }] });
    expect(report.total).toMatchObject({ cost: 3.96, calls: 3, unpricedCalls: 0 });
  });

  it('refuses the request that would pass a customer limit and leaves other customers alone', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    await (await ledger.begin(call()))!.settle(answered(9_500, 0));
    await expect(ledger.begin(call())).rejects.toMatchObject({ name: 'ProviderBudgetError', reason: 'customer-cost', customer: 'tea' });
    expect(await ledger.begin(call({ account: '9' }))).toBeDefined();
    expect((await ledger.report()).customers!.find(row => row.id === 'tea')).toMatchObject({ calls: 1, current: { cost: 9.5 } });
  });

  it('starts over in the next period, in the configured zone', async () => {
    const { ledger, clock } = await ledgerOn(':memory:', base);
    await (await ledger.begin(call()))!.settle(answered(10_000, 0));
    clock.now = Date.parse('2026-12-31T15:59:00Z');
    await expect(ledger.begin(call())).rejects.toBeInstanceOf(ProviderBudgetError);
    clock.now = Date.parse('2026-12-31T16:00:00Z');
    expect(dayOf(clock.now, 'Asia/Shanghai')).toBe('2027-01-01');
    expect(await ledger.begin(call())).toBeDefined();
  });

  it('holds for parallel requests of processes sharing one database', async () => {
    const filename = file(), { customers: _, ...budget } = base;
    const processes = await Promise.all([1, 2, 3].map(() => ledgerOn(filename, { ...budget, maxCost: 5.5 })));
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_value, index) => processes[index % 3]!.ledger.begin(call())));
    const admitted = results.flatMap(result => result.status === 'fulfilled' ? [result.value!] : []);
    // Each request sets a little over 1 unit aside: 1000 output tokens and its short input.
    expect(admitted.length).toBeLessThanOrEqual(5);
    expect(admitted.length).toBeGreaterThan(0);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ reason: 'total-cost' });
    await Promise.all(admitted.map(ticket => ticket.settle(answered(1_000, 0))));
    let more = 0;
    while (more < 10 && await processes[more % 3]!.ledger.begin(call()).then(ticket => ticket!.settle(answered(1_000, 0)).then(() => true), () => false)) more++;
    expect(admitted.length + more).toBe(5);
  });

  it('gives a rejected request back and estimates an unreported one', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    await (await ledger.begin(call()))!.settle({ kind: 'rejected' });
    expect((await ledger.report()).total).toMatchObject({ calls: 0, cost: 0 });
    await (await ledger.begin(call({ text: 'a'.repeat(400) })))!.settle({ kind: 'answered', text: '你好吗' });
    const { total } = await ledger.report();
    expect(total).toMatchObject({ calls: 1, estimatedCalls: 1, outputTokens: 3 });
    expect(total!.inputTokens).toBeGreaterThanOrEqual(100);
  });

  it('refuses unpriced models only under a cost limit', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    await expect(ledger.begin(call({ model: 'other' }))).rejects.toMatchObject({ reason: 'unpriced' });
    await (await ledger.begin(call({ model: 'other', account: '9' })))!.settle(answered(10, 5));
    expect((await ledger.report()).unassigned).toMatchObject({ cost: 0, tokens: 15, unpricedCalls: 1 });
  });

  it('enforces token limits without any price', async () => {
    const { ledger } = await ledgerOn(':memory:', { timeZone: 'UTC', maxTokens: 3_000 });
    await (await ledger.begin(call()))!.settle(answered(2_500, 0));
    await expect(ledger.begin(call())).rejects.toMatchObject({ reason: 'total-tokens' });
  });

  it('refuses when the ledger cannot be read, but only under a limit', async () => {
    const { ledger, database } = await ledgerOn(':memory:', base);
    vi.spyOn(database.models, 'get').mockReturnValue(undefined);
    await expect(ledger.begin(call())).rejects.toMatchObject({ reason: 'ledger-unavailable' });
    await expect((await ledger.begin(call({ account: '9' })))!.settle(answered(1, 1))).resolves.toBeUndefined();
  });

  it('releases what a dead process had set aside and prunes old rows', async () => {
    const { ledger, clock, database } = await ledgerOn(':memory:', { ...base, retentionDays: 62 });
    await ledger.begin(call());
    expect((await ledger.report()).customers![0]).toMatchObject({ id: 'tea', current: { cost: expect.closeTo(1, 1) } });
    clock.now += 2 * 60 * 60_000;
    expect((await ledger.report()).customers!.find(row => row.id === 'tea')).toMatchObject({ current: { cost: expect.closeTo(0, 1) } });
    clock.now += 70 * 86_400_000;
    await ledger.report();
    expect(await database.models.get(AI_SPEND_TABLE)!.count!()).toBe(0);
  });

  it('leaves personal accounts and unconfigured deployments alone', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    expect(await ledger.begin(call({ personal: true }))).toBeUndefined();
    const previous = await ledger.configure(undefined);
    expect(previous?.currency).toBe('CNY');
    expect(await ledger.begin(call())).toBeUndefined();
    expect(await ledger.report()).toEqual({ enabled: false });
  });

  it('attributes requests without a chat of their own to the surrounding one', async () => {
    const { ledger } = await ledgerOn(':memory:', base);
    const { sceneKey: _scene, ...context } = call().context;
    const chat = subjectSpendTarget([{ userId: 'u', groupId: 'icqq:9:20002', owner: false }]);
    await runWithSpendTarget(chat, async () => (await ledger.begin({ ...call(), context }))!.settle(answered(1_000, 0)));
    expect((await ledger.report()).customers![0]).toMatchObject({ id: 'gym', cost: 1 });
    expect(subjectSpendTarget([{ userId: 'u', groupId: 'icqq:9:1', owner: false }, { userId: 'u', groupId: 'icqq:9:2', owner: false }])).toBeNull();
    // A job without a chat, started from one: nobody's.
    await runWithSpendTarget(chat, () => runWithSpendTarget(null, async () => (await ledger.begin({ ...call(), context }))!.settle(answered(3_000, 0))));
    expect((await ledger.report()).unassigned).toMatchObject({ cost: 3, sources: [] });
  });
});

describe('spend attribution', () => {
  const settings = resolveAiBudget({ customers: [
    { id: 'group', conversations: ['icqq:group:678'] },
    { id: 'server', conversations: ['discord:channel:guild'] },
    { id: 'mail', accounts: ['email:a:b'] },
  ] })!;
  const endpoint = (adapter: string) => ({ adapter, id: 'capability' });
  it('finds the enclosing chat by its full address, for turns and plugin completions', () => {
    const temporary = { endpoint: endpoint('icqq'), kind: 'private', id: '1', parent: { kind: 'group', id: '678' } } as never;
    expect(spendCustomerOf(settings, conversationSpendTarget(temporary, '10001'))).toBe('group');
    const subject = { userId: 'u', owner: false, groupId: 'discord:bot:42', chat: { platform: 'discord', account: 'bot', kind: 'channel', id: '42', parent: { kind: 'channel', id: 'guild' } } } as const;
    expect(spendCustomerOf(settings, subjectSpendTarget([subject, subject])!)).toBe('server');
  });
  it('keeps the surrounding chat for a subject that names none', () => {
    expect(subjectSpendTarget([{ userId: 'u', owner: false }])).toBeUndefined();
    const chat = (kind: 'private' | 'group') => ({ userId: 'u', owner: false, chat: { platform: 'icqq', account: '1', kind, id: '5' } });
    expect(subjectSpendTarget([chat('private'), chat('group')])).toBeNull();
  });
  it('keeps account ids that contain a colon', () => {
    const chat = { platform: 'email', account: 'a:b', kind: 'private', id: 'C' } as const;
    expect(spendCustomerOf(settings, subjectSpendTarget([{ userId: 'u', owner: false, chat }])!)).toBe('mail');
  });
  it('sets input aside for attached media', () => {
    const request = (count: number) => ({ kind: 'language', request: { context: { systemPrompt: '', messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }], timestamp: 0, media: Array.from({ length: count }, () => ({ type: 'image', data: {} })) }] } } }) as never;
    expect(estimateInput(request(2)) - estimateInput(request(0))).toBe(3_000);
  });
});

describe('resolveAiBudget', () => {
  it('is absent by default and reads numbers from the environment', () => {
    expect(resolveAiBudget(undefined)).toBeUndefined();
    expect(resolveAiBudget({ maxCost: '12.5' })!.limit).toEqual({ cost: 12_500_000_000 });
    expect(resolveAiBudget({ maxCost: 0 })!.limit).toEqual({});
  });
  it.each([
    [{ maxcost: 5 }, /unknown key "maxcost"/],
    [{ maxCost: 'abc' }, /maxCost must be a number/],
    [{ maxCost: -1 }, /maxCost must be a number/],
    [{ timeZone: 'Mars/Base' }, /timeZone/],
    [{ retentionDays: 10 }, /retentionDays/],
    [{ prices: { m: { input: 1 } } }, /needs both input and output/],
    [{ prices: { m: {} } }, /needs input and output, or image/],
    [{ customers: [{ id: 'a' }, { id: 'a' }] }, /used twice/],
    [{ customers: [{ id: 'a', accounts: ['icqq:1'] }, { id: 'b', accounts: ['icqq:1'] }] }, /already belongs to customer "a"/],
    [{ customers: [{ id: 'a', conversations: ['678'] }] }, /<platform>:<id>/],
  ])('rejects %j', (value, message) => { expect(() => resolveAiBudget(value)).toThrow(message); });
});

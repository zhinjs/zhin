import { isUntrustedContent } from 'zhin.js';
import { reminderNotification } from '../src/literal.js';
import { literalText } from './literal-text.js';
import { createTestEventGateway } from '../../../adapters/test-utils/endpoint.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Adapter, AdapterIndex, createEndpointSpecification, defineAdapter, endpointSpec, adapterFeatureId, endpointEventGatewayToken, type EndpointSendRequest } from '../../../../packages/im/adapter/src/index.js';
import { CommandIndex, commandFeatureId } from '../../../../packages/im/command/src/index.js';
import { MiddlewareIndex, defineMiddleware, middlewareFeatureId } from '../../../../packages/im/middleware/src/index.js';
import { SnapshotStore, createCapabilitySlot, createSnapshotView, rootPluginId, childPluginId, PluginDatabaseHost, type SnapshotState } from '../../../../packages/im/kernel/src/index.js';
import { ImRuntime, type IncomingMessage } from '../../../../packages/im/core/src/plugin-runtime/im/index.js';
import type { OutboundEnvelope } from '../../../../packages/im/core/src/plugin-runtime/im/contracts.js';
import { EndpointDeliveryError } from '@zhin.js/im';
import { createDatabaseHost } from '../../../../packages/im/core/src/plugin-runtime/im/index.js';
import { sqliteAvailable } from '../../../../packages/im/zhin/tests/instance/sqlite-availability.js';
import create from '../commands/remind/create/index.js';
import cancel from '../commands/remind/cancel/index.js';
import { ReminderService } from '../src/service.js';
import { reminderServiceToken } from '../src/runtime.js';
import type { ReminderConfig } from '../src/config.js';

async function fixture(options: { afterSend?: (count: number) => void; locale?: 'zh-CN' | 'en'; prefix?: string; timezone?: string; interactive?: 'native' | 'text' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zhin-create-reminder-'));
  const database = createDatabaseHost({ dialect: 'sqlite', filename: join(directory, 'state.sqlite') }); await database.start();
  const root = rootPluginId(); const owner = childPluginId(root, 'personal'); const sent: EndpointSendRequest[] = []; let uncertainIn = 0;
  const outbound = { send: vi.fn(async () => null), sendTarget: vi.fn(async () => 'unused') };
  const config: ReminderConfig & { commandPrefix: string; locale: 'zh-CN' | 'en' } = { timezone: options.timezone ?? 'UTC', maxTasks: 20, adminMaxTasks: 20,
    maxTasksPerSender: 10, batchSize: 5, missedGraceSeconds: 15, commandPrefix: options.prefix ?? '/', locale: options.locale ?? 'zh-CN' };
  const service = new ReminderService(new PluginDatabaseHost(owner, database).state, outbound, config);
  const added = vi.spyOn(service, 'add');
  class MemoryClient {
    async send(request: EndpointSendRequest) {
      sent.push(request);
      options.afterSend?.(sent.length);
      if (uncertainIn > 0 && --uncertainIn === 0) throw new EndpointDeliveryError('delivery_unconfirmed', 'synthetic unknown', 'unknown');
      return `message-${sent.length}`;
    }
  }
  class MemoryEndpoint extends MemoryClient {
    readonly [endpointSpec] = createEndpointSpecification(this, {
      start() {}, open() {}, close() {}, stop() {}, send: request => this.send(request),
    });
  }
  class MemoryAdapter extends Adapter<MemoryEndpoint> { protected createEndpoint() { return new MemoryEndpoint(); } }
  const slots = ['first', 'second'].map(localName => createCapabilitySlot({ owner: root, feature: adapterFeatureId, localName,
    source: `/adapters/${localName}/index.ts`, definition: defineAdapter({ capabilities: ['inbound', 'outbound'],
      segments: { interactive: options.interactive ?? 'text', markdown: options.interactive === 'native' ? 'native' : 'text', outboundMedia: ['url'] }, createAdapter: () => new MemoryAdapter() }) }));
  const command = createCapabilitySlot({ owner, feature: commandFeatureId, localName: 'remind/create',
    source: '/commands/remind/create/index.ts', definition: create });
  const cancelCommand = createCapabilitySlot({ owner, feature: commandFeatureId, localName: 'remind/cancel',
    source: '/commands/remind/cancel/index.ts', definition: cancel });
  const requesters: string[] = [];
  const middleware = createCapabilitySlot({ owner: root, feature: middlewareFeatureId, localName: 'observe',
    source: '/middlewares/observe/index.ts', definition: defineMiddleware<OutboundEnvelope>({ target: 'outbound',
      async handle({ input }, next) { requesters.push(input.requester); await next(); },
    }) });
  const capabilities = [...slots, command, cancelCommand, middleware];
  const state: SnapshotState = { root, tree: new Map([
    [root, { id: root, instanceKey: 'root', packageName: '@test/root', packageRoot: directory, children: [owner] }],
    [owner, { id: owner, parent: root, instanceKey: 'personal', packageName: '@test/reminder', packageRoot: directory, children: [] }],
  ]), config: new Map([[root, config], [owner, config]]), capabilities: new Map(capabilities.map(slot => [slot.id, slot])), projections: new Map(),
    resources: new Map([
      [root, new Map([[endpointEventGatewayToken.id, createTestEventGateway()]])],
      [owner, new Map([[endpointEventGatewayToken.id, createTestEventGateway()], [reminderServiceToken.id, service]])],
    ]) };
  const view = createSnapshotView(0, state);
  const adapters = await AdapterIndex.create(slots, view, new AbortController().signal);
  const index = new CommandIndex([command, cancelCommand], view);
  const store = new SnapshotStore({ ...state, projections: new Map([
    [adapterFeatureId, adapters], [commandFeatureId, index], [middlewareFeatureId, new MiddlewareIndex([middleware], view)],
  ]) });
  const im = new ImRuntime(); im.attach(store); await adapters.start(); adapters.open();
  const conversation = { endpoint: im.endpoints.list()[0]!.endpoint, kind: 'channel' as const, id: 'room',
    parent: { kind: 'channel' as const, id: 'parent' }, threadId: 'topic' };
  const receive = async (content: string, overrides: Partial<IncomingMessage> = {}) => {
    const payload = { conversation, sender: { id: 'alice', name: 'Alice' }, content, ...overrides };
    const endpoint = im.endpoints.list().find(item => item.id === payload.conversation.endpoint.id)!.endpoint;
    return im.endpointEvents.receive({ name: 'message.receive', endpoint, payload, client: adapters.clientById(endpoint.id as typeof slots[number]['id']) });
  };
  return { sent, requesters, service, added, outbound, index, store, adapters, im, conversation, receive, owner,
    failPrompt: (after = 1) => { uncertainIn = after; },
    close: async () => { service.stop(); await store.close(); await adapters.stop(); await database.stop(); await rm(directory, { recursive: true, force: true }); },
  };
}
function rendered(sent: EndpointSendRequest[]): string { return JSON.stringify(sent.map(item => item.payload)); }

// Every case starts a Root with SQLite and real HMR modules, which a loaded CI runner can stretch past 10 s.
describe.skipIf(!sqliteAvailable)('remind create through actual CommandIndex, interaction and SQLite', { timeout: 30_000 }, () => {
  afterEach(() => vi.restoreAllMocks());

  it('accepts a Chinese confirmation in an English flow, preserves its locale and formats the actual prefix', async () => {
    const f = await fixture({ locale: 'en', prefix: '!' });
    const now = 1_800_000_000_000; const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const pending = f.receive('!remind create "in 10 minutes" Ship the report');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('Create this reminder?'));
      expect(rendered(f.sent)).not.toContain('确认创建');
      await f.receive('maybe later');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('No reminder was created. Enter'));
      expect(f.added).not.toHaveBeenCalled();
      // #1250 第 74 批: confirm words are not tied to the flow's language.
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      const tasks = await f.service.list({ senderId: 'alice', target: f.conversation });
      expect(tasks[0]).toMatchObject({ locale: 'en', text: 'Ship the report', nextRunAt: now + 600_000 });
      clock.mockReturnValue(now + 600_000); await f.service.tick();
      expect(f.outbound.sendTarget).toHaveBeenCalledWith(f.conversation, reminderNotification('⏰ Reminder: Ship the report', { target: 'alice', name: 'Alice' }), { locale: 'en' });
      const incomplete = f.receive('!remind create');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('When should I remind you?'));
      await f.receive('cancel'); await incomplete;
      expect(rendered(f.sent)).toContain('Cancelled. No reminder was created.');
    } finally { await f.close(); }
  });

  it('puts the preview and native 确认 / 取消 buttons in one message, and a click answers it (#1250)', async () => {
    const f = await fixture({ interactive: 'native' }); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create 10分钟后 喝水');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      expect(f.sent).toHaveLength(1);
      const segments = f.sent[0]!.payload as Array<{ type: string; data: Record<string, unknown> }>;
      const markdown = segments.find(segment => segment.type === 'markdown')!.data.content as string;
      expect(markdown).toContain('内容：');
      expect(markdown).toContain('喝水');
      expect(markdown).toContain('UTC');
      const keyboard = segments.find(segment => segment.type === 'keyboard')!.data as { rows: Array<Array<{ label: string; payload: string }>> };
      const buttons = keyboard.rows.flat();
      expect(buttons.map(button => button.label)).toEqual(['确认', '取消']);
      // Another participant's click is never the starter's answer.
      await f.receive('', { sender: { id: 'bob' }, segments: [{ type: 'action', data: { id: 'interaction-1', payload: buttons[0]!.payload } }] });
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('', { segments: [{ type: 'action', data: { id: 'interaction-1', payload: buttons[0]!.payload } }] }); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      expect(await f.service.list({ senderId: 'alice', target: f.conversation })).toMatchObject([{ text: '喝水' }]);
    } finally { await f.close(); }
  });

  it('cancels from the 取消 button without writing', async () => {
    const f = await fixture({ interactive: 'native' });
    try {
      const pending = f.receive('/remind create 10分钟后 喝水');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      const segments = f.sent[0]!.payload as Array<{ type: string; data: Record<string, unknown> }>;
      const buttons = (segments.find(segment => segment.type === 'keyboard')!.data as { rows: Array<Array<{ payload: string }>> }).rows.flat();
      await f.receive('', { segments: [{ type: 'action', data: { id: 'interaction-2', payload: buttons[1]!.payload } }] }); await pending;
      expect(f.added).not.toHaveBeenCalled();
      expect(rendered(f.sent)).toContain('已取消，未创建提醒。');
    } finally { await f.close(); }
  });

  it('keeps underscores, Markdown and backticks in the text literal on Markdown endpoints', async () => {
    const f = await fixture({ interactive: 'native' }); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const text = '**不是粗体** `code` ```` fence';
      const pending = f.receive(`/remind create 10分钟后 ${text}`, { conversation: { ...f.conversation, threadId: 'topic_a_b' } });
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      const segments = f.sent[0]!.payload as Array<{ type: string; data: Record<string, unknown> }>;
      const markdown = segments.find(segment => segment.type === 'markdown')!.data.content as string;
      expect(markdown).toContain(`\`\`\`\`\`\n${text}\n\`\`\`\`\``);
      await f.receive('取消', { conversation: { ...f.conversation, threadId: 'topic_a_b' } }); await pending;
      expect(f.added).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it('accepts an English confirmation in a Chinese flow, full-width and with trailing punctuation', async () => {
    const f = await fixture();
    try {
      const pending = f.receive('/remind create 10分钟后 正文');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      await f.receive('我不确定');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('请明确输入'));
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('Ｃｏｎｆｉｒｍ！'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it.each(['Cancel.', '退出', 'QUIT'])('cancels a Chinese flow on %s at a follow-up question and at the confirmation', async word => {
    const f = await fixture();
    try {
      const asking = f.receive('/remind create 10分钟后');
      await vi.waitFor(() => expect(f.sent.length).toBeGreaterThan(0));
      await f.receive(word); await asking;
      const confirming = f.receive('/remind create 10分钟后 正文');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      await f.receive(word); await confirming;
      expect(f.added).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  // #1250 第 74 批审查 L2: a cancel word given as a command argument is data, not a cancellation.
  it('creates a reminder whose text is a cancel word given as a command argument', async () => {
    const f = await fixture();
    try {
      const pending = f.receive('/remind create 明天9点 退出');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      expect(rendered(f.sent)).toContain('退出');
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      const tasks = await f.service.list({ senderId: 'alice', target: f.conversation });
      expect(tasks[0]).toMatchObject({ text: '退出' });
    } finally { await f.close(); }
  });

  it('re-sends the confirmation prompt at most once while the sender keeps chatting (reminder-confirm-captures-chat)', async () => {
    const f = await fixture();
    try {
      const pending = f.receive('/remind create 10分钟后 喝水');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      const prompts = () => f.sent.filter(item => JSON.stringify(item.payload).includes('确认创建')).length;
      expect(prompts()).toBe(1);
      await f.receive('今天谁去吃饭');
      await vi.waitFor(() => expect(prompts()).toBe(2));
      await f.receive('哈哈');
      await f.receive('好吧');
      expect(prompts()).toBe(2);
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it('requires confirmation even with complete arguments and creates exactly one personal task', async () => {
    const f = await fixture(); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create 10分钟后 交周报');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      expect(rendered(f.sent)).toContain('UTC');
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      const tasks = await f.service.list({ senderId: 'alice', target: f.conversation });
      expect(tasks).toHaveLength(1); expect(tasks[0]).toMatchObject({ text: '交周报', nextRunAt: 1_800_000_600_000 });
      // #1250: the created task is dated like the preview, in the configured zone.
      expect(rendered(f.sent)).toContain('已创建提醒\\n2027-01-15 08:10 (UTC)\\n交周报\\n不需要了就发 /取消提醒 ');
      await f.receive('确认'); expect(f.added).toHaveBeenCalledTimes(1); expect(f.outbound.sendTarget).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it('keeps chat, account and capability IDs out of the preview and the answer', async () => {
    const f = await fixture(); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create 10分钟后 喝水');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      await f.receive('好的'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      const [task] = await f.service.list({ senderId: 'alice', target: f.conversation });
      for (const internal of ['zhin.adapter', 'channel', 'room', '\\u0000', task!.id]) expect(rendered(f.sent)).not.toContain(internal);
    } finally { await f.close(); }
  });

  it('creates from one whole sentence without asking again', async () => {
    const f = await fixture({ prefix: '' }); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      await f.receive('提醒我十分钟后喝水');
      await f.receive('remind me in 2 hours to stretch');
      expect((await f.service.list({ senderId: 'alice', target: f.conversation })).map(task => [task.text, task.nextRunAt - 1_800_000_000_000]))
        .toEqual([['喝水', 600_000], ['stretch', 7_200_000]]);
      expect(rendered(f.sent)).not.toContain('确认创建');
      expect(rendered(f.sent)).toContain('不需要了就发 取消提醒 ');
      await f.receive('他说提醒我十分钟后喝水');
      expect(f.sent).toHaveLength(2);
      const [undo] = /取消提醒 [\da-f]{8}/u.exec(rendered(f.sent))!;
      await f.receive(undo);
      expect(rendered(f.sent)).toContain('已取消提醒');
    } finally { await f.close(); }
  });

  it('confirms a wall-clock sentence while no timezone is set, and says it reads it as UTC', async () => {
    const f = await fixture({ prefix: '', timezone: '' }); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('提醒我明天九点半开会');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      expect(rendered(f.sent)).toContain('还没设置时区');
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('不用了'); await pending;
      await f.receive('提醒我半小时后开会');
      expect(rendered(f.sent)).toContain('30 分钟后 | 2027-01-15 08:30 (UTC)');
      expect(f.added).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it('asks for missing fields, corrects invalid time and never treats a repeated command as body text', async () => {
    const f = await fixture(); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('什么时候'));
      await f.receive('每天九点');
      await vi.waitFor(() => expect(f.sent.length).toBeGreaterThanOrEqual(2));
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('10分钟后');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('提醒你做什么'));
      await f.receive('/remind create 20分钟后 其他任务');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('先取消'));
      const asked = f.sent.length;
      await f.receive('/新建提醒 20分钟后 其他任务');
      await vi.waitFor(() => expect(f.sent.length).toBeGreaterThan(asked));
      await f.receive('写周报');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1); expect(literalText(f.added.mock.calls[0]![1])).toBe('写周报');
    } finally { await f.close(); }
  });

  it('preserves quoted multi-word time and literal Markdown reminder text in the confirmation', async () => {
    const f = await fixture(); vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const text = '**正文** [链接](https://example.org/a_b)\n```literal```\n<h1>不是HTML</h1> # 不应伪装为标题';
      const pending = f.receive(`/remind create "明天 上午九点" ${text}`);
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      // One message (preview + confirmation); on this text-only endpoint the Markdown prompt and its
      // buttons degrade to text, and the reminder text survives verbatim (fenced, never interpreted).
      expect(f.sent).toHaveLength(1);
      const content = f.sent[0]!.payload as Array<{ type: string; data: { text?: string } }>;
      expect(content.every(segment => segment.type === 'text')).toBe(true);
      expect(f.requesters[0]).toBe(f.owner);
      expect(content.map(segment => segment.data.text ?? '').join('')).toContain(text);
      expect(rendered(f.sent)).toContain('2027-01-16 09:00:00');
      await f.receive('确认'); await pending;
      expect(literalText(f.added.mock.calls[0]![1])).toBe(text);
    } finally { await f.close(); }
  });

  it.each(['time', 'body', 'confirmation'])('accepts cancellation at the %s step without writing', async step => {
    const f = await fixture();
    try {
      const pending = f.receive(step === 'time' ? '/remind create' : step === 'body' ? '/remind create 10分钟后' : '/remind create 10分钟后 正文');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain(step === 'confirmation' ? '确认创建' : step === 'body' ? '提醒你做什么' : '什么时候')); await f.receive('取消'); await pending;
      expect(f.added).not.toHaveBeenCalled(); expect(rendered(f.sent)).toContain('已取消');
    } finally { await f.close(); }
  });

  it('rejects another sender, account, parent and thread before accepting the originating confirmation', async () => {
    const f = await fixture();
    try {
      const pending = f.receive('/remind create 10分钟后 正文'); await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      await f.receive('确认', { sender: { id: 'bob' } });
      await f.receive('确认', { conversation: { ...f.conversation, endpoint: f.im.endpoints.list()[1]!.endpoint } });
      await f.receive('确认', { conversation: { ...f.conversation, parent: { kind: 'channel', id: 'other-parent' } } });
      await f.receive('确认', { conversation: { ...f.conversation, threadId: 'other-thread' } });
      expect(f.added).not.toHaveBeenCalled(); await f.receive('确认'); await pending; expect(f.added).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it('runs concurrent senders and exact conversations without sharing reminder drafts', async () => {
    const f = await fixture();
    try {
      const sources = [
        { conversation: f.conversation, sender: { id: 'alice' } },
        { conversation: f.conversation, sender: { id: 'bob' } },
        { conversation: { ...f.conversation, endpoint: f.im.endpoints.list()[1]!.endpoint }, sender: { id: 'alice' } },
        { conversation: { ...f.conversation, parent: { kind: 'channel' as const, id: 'other-parent' } }, sender: { id: 'alice' } },
        { conversation: { ...f.conversation, threadId: 'other-topic' }, sender: { id: 'alice' } },
      ];
      const pending = sources.map((source, index) => f.receive(`/remind create 10分钟后 reminder-${index}`, source));
      await vi.waitFor(() => expect(f.sent.filter(item => JSON.stringify(item.payload).includes('确认创建'))).toHaveLength(5));
      await Promise.all(sources.map(source => f.receive('确认', source))); await Promise.all(pending);
      expect(f.added).toHaveBeenCalledTimes(5);
      for (const [index, source] of sources.entries()) {
        const tasks = await f.service.list({ senderId: source.sender.id, target: source.conversation });
        expect(tasks).toHaveLength(1); expect(tasks[0]!.text).toBe(`reminder-${index}`);
      }
    } finally { await f.close(); }
  });

  it('does not extend a logical step after invalid input and sends one timeout notice only', async () => {
    const f = await fixture(); vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }); vi.setSystemTime(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create');
      await vi.waitFor(() => expect(f.sent).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(50_000); await f.receive('每天九点');
      await vi.waitFor(() => expect(f.sent).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(11_000); await pending;
      expect(f.added).not.toHaveBeenCalled();
      const notices = f.sent.filter(item => JSON.stringify(item.payload).includes('提醒输入超时，未创建提醒'));
      expect(notices).toHaveLength(1);
      expect((await f.service.list({ senderId: 'alice', target: f.conversation }))).toEqual([]);
    } finally { vi.useRealTimers(); await f.close(); }
  });

  it('does not create after an expired confirmation or unknown prompt delivery', async () => {
    const f = await fixture(); const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const pending = f.receive('/remind create 1秒后 正文'); await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      clock.mockReturnValue(Date.now() + 2000); await f.receive('确认'); await pending;
      expect(f.added).not.toHaveBeenCalled(); expect(rendered(f.sent)).toContain('不会自动顺延');
      f.failPrompt(); await f.receive('/remind create 10分钟后 unknown'); expect(f.added).not.toHaveBeenCalled();
      expect(f.sent.filter(item => JSON.stringify(item.payload).includes('内容：') && JSON.stringify(item.payload).includes('unknown'))).toHaveLength(1);
    } finally { await f.close(); }
  });

  it('continues an admitted confirmation across HMR and creates once after the original sender confirms', async () => {
    const f = await fixture();
    try {
      const pending = f.receive('/remind create 10分钟后 retained');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      const before = f.sent.length;
      f.store.commit(0, { snapshot: f.store.current, dispose() {} });
      expect(f.sent).toHaveLength(before); expect(f.added).not.toHaveBeenCalled();
      await f.receive('确认', { sender: { id: 'bob' } });
      expect(f.added).not.toHaveBeenCalled();
      await f.receive('确认'); await pending;
      expect(f.added).toHaveBeenCalledTimes(1);
      expect(await f.service.list({ senderId: 'alice', target: f.conversation })).toMatchObject([{ text: 'retained' }]);
      await f.receive('确认'); expect(f.added).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it.each(['account stop', 'Root close'] as const)('cancels a pending confirmation on %s without writing or sending a late notice', async action => {
    const f = await fixture();
    let pending: Promise<unknown> | undefined, closing: Promise<unknown> | undefined;
    try {
      pending = f.receive('/remind create 10分钟后 cancelled');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建'));
      const before = f.sent.length;
      closing = action === 'account stop' ? f.adapters.stop() : f.store.close();
      await pending; await closing;
      expect(f.sent).toHaveLength(before); expect(f.added).not.toHaveBeenCalled();
      expect(await f.service.list({ senderId: 'alice', target: f.conversation })).toEqual([]);
    } finally { await f.close(); await Promise.allSettled([pending, closing]); }
  });

  it('does not create or retry when the confirmation question has unknown delivery', async () => {
    const f = await fixture();
    try {
      f.failPrompt(); await f.receive('/remind create 10分钟后 正文');
      await f.receive('确认');
      expect(f.added).not.toHaveBeenCalled();
      expect(f.sent.filter(item => JSON.stringify(item.payload).includes('确认创建这条提醒'))).toHaveLength(1);
      expect(rendered(f.sent)).toContain('未创建提醒');
    } finally { await f.close(); }
  });

  // The preview is the confirmation prompt itself (#1250), so a deadline that elapses while it is
  // delivered leaves nothing to answer: a late confirmation is not taken, nothing is written and
  // exactly one timeout notice follows.
  it('reports an elapsed total deadline during prompt delivery once and never writes on a late confirmation', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }); vi.setSystemTime(1_800_000_000_000);
    const f = await fixture({ afterSend: count => { if (count === 1) vi.setSystemTime(1_800_000_181_000); } });
    try {
      const pending = f.receive('/remind create 10分钟后 正文');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('确认创建这条提醒'));
      await f.receive('确认');
      expect(f.added).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(61_000); await pending;
      expect(f.added).not.toHaveBeenCalled();
      expect(f.sent.filter(item => JSON.stringify(item.payload).includes('提醒输入超时，未创建提醒'))).toHaveLength(1);
      expect(await f.service.list({ senderId: 'alice', target: f.conversation })).toEqual([]);
    } finally { vi.useRealTimers(); await f.close(); }
  });

  // An expired prompt is not retained across HMR: Core retires its operation, which can no longer
  // send, so the flow ends without writing, re-prompting or a late notice from the retired author.
  it('never writes or re-prompts when retained prompt delivery crosses HMR and the total deadline', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }); vi.setSystemTime(1_800_000_000_000);
    const f: Awaited<ReturnType<typeof fixture>> = await fixture({ afterSend: count => {
      if (count !== 1) return;
      f.store.commit(0, { snapshot: f.store.current, dispose() {} });
      vi.setSystemTime(1_800_000_181_000);
    } });
    try {
      const pending = f.receive('/remind create 10分钟后 old-preview');
      await vi.waitFor(() => expect(rendered(f.sent)).toContain('old-preview'));
      await f.receive('确认');
      await vi.advanceTimersByTimeAsync(61_000); await pending;
      expect(f.sent).toHaveLength(1);
      expect(f.added).not.toHaveBeenCalled();
      expect(await f.service.list({ senderId: 'alice', target: f.conversation })).toEqual([]);
    } finally { vi.useRealTimers(); await f.close(); }
  });

  it('keeps help and non-IM execution read-only', async () => {
    const f = await fixture();
    try {
      await f.receive('/remind create --help'); expect(rendered(f.sent)).toContain('when'); expect(rendered(f.sent)).not.toContain('什么时候');
      const result = await f.index.execute('remind create 10分钟后 正文'); expect(isUntrustedContent(result)).toBe(true); expect(literalText(result)).toContain('真实聊天'); expect(f.added).not.toHaveBeenCalled();
      const reply = vi.fn(async () => ({ status: 'sent' }));
      const source = { conversation: f.conversation, content: 'remind create 10分钟后 正文', sender: { id: 'alice' }, $reply: reply };
      const noInteraction = await f.index.dispatch({ input: source.content, source });
      expect(literalText(noInteraction.value)).toContain('真实聊天'); expect(reply).not.toHaveBeenCalled();
      const noSender = await f.index.dispatch({ input: source.content, source: { ...source, sender: { id: '' } } });
      expect(literalText(noSender.value)).toContain('真实聊天'); expect(f.added).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });
});

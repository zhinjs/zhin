import { describe, expect, it, vi } from 'vitest';
import {
  SnapshotStore,
  capabilityId,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  userLocalePreferencesToken,
  type UserLocalePreferences,
  type CapabilitySlot,
  type FeatureId,
  type SnapshotState,
} from '@zhin.js/kernel';
import {
  AdapterIndex,
  Adapter, endpointSpec, createEndpointSpecification, type Endpoint,
  type EndpointSendRequest,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
  type EndpointEvent,
} from '@zhin.js/adapter';
import { CommandIndex, commandFeatureId, defineCommand } from '@zhin.js/command';
import { HandlerIndex, defineHandler, handlerFeatureId } from '@zhin.js/handler';
import {
  ImRuntime,
  Message,
  type MessageDispatchResult,
  type SendContent,
} from '../../src/plugin-runtime/im/index.js';
import { RuntimeInteractiveRouter } from '../../src/plugin-runtime/im/interactive-router.js';
import { RuntimeInteractionCoordinator } from '../../src/plugin-runtime/im/interaction-runtime.js';

class InteractionClient {
  constructor(readonly sent: unknown[]) {}
  send(request: EndpointSendRequest) { this.sent.push(request); return `sent-${this.sent.length}`; }
}
class InteractionEndpoint extends InteractionClient implements Endpoint {
  readonly [endpointSpec] = createEndpointSpecification(this, { start() {}, open() {}, close() {}, stop() {}, send: request => this.send(request) });
}
class InteractionAdapter extends Adapter<InteractionEndpoint> {
  constructor(private readonly sent: unknown[]) { super(); }
  protected createEndpoint() { return new InteractionEndpoint(this.sent); }
}

const ignoredEndpointEvents = Object.freeze({
  async run<T>(this: import('@zhin.js/adapter').EndpointEventGateway, receive: (receipt: import('@zhin.js/adapter').EndpointReceipt) => T | Promise<T>) { return receive(this); },
  receive: async (_event: EndpointEvent) => undefined,
});

const fixtureStores = new WeakMap<ImRuntime, SnapshotStore>();

function receive(
  im: ImRuntime,
  payload: Parameters<ImRuntime['endpointEvents']['receive']>[0]['payload'],
): Promise<MessageDispatchResult> {
  const input = payload as { conversation?: { endpoint?: { id?: string } } };
  const endpoint = im.endpoints.list().find(row => row.id === input.conversation?.endpoint?.id)?.endpoint;
  if (!endpoint) throw new Error('Unknown interaction fixture Endpoint');
  return im.endpointEvents.receive(Object.freeze({
    name: 'message.receive',
    payload,
    endpoint: { ...endpoint, id: endpoint.id as Parameters<ImRuntime['endpointEvents']['receive']>[0]['endpoint']['id'] },
    client: (fixtureStores.get(im)!.current.projections.get(adapterFeatureId) as AdapterIndex).clientById(endpoint.id as never),
  })) as Promise<MessageDispatchResult>;
}

function baseState(slots: readonly CapabilitySlot[]): SnapshotState {
  const root = rootPluginId();
  return {
    root,
    tree: new Map([[root, {
      id: root,
      instanceKey: 'root',
      packageName: '@test/root',
      packageRoot: '/project',
      children: [],
    }]]),
    config: new Map([[root, { commandPrefix: '/' }]]),
    resources: new Map([[root, new Map([[
      endpointEventGatewayToken.id,
      ignoredEndpointEvents,
    ]])]]),
    capabilities: new Map(slots.map((slot) => [slot.id, slot])),
    projections: new Map(),
  };
}

describe('UserInteraction via ImRuntime', () => {
  it('lets a current numeric question accept the label of an expired button', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const router = new RuntimeInteractiveRouter(100);
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    const reply = vi.fn(async () => ({ status: 'sent' as const }));
    const message = new Message(
      { conversation: conversation, content: '1', sender: { id: 'alice' } },
      { generation: 1, reply: reply },
    );
    const abort = new AbortController();
    try {
      router.rememberFallback(conversation, 1, { '1': 'old:button:action' });
      clock.mockReturnValue(1100);
      const answer = interactions.create(message).ask({ type: 'number', title: '数量', min: 1, signal: abort.signal }).catch(error => error);
      await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(interactions.resolveClaim(message)).toBe(true));
      await expect(answer).resolves.toBe(1);
      expect(reply).toHaveBeenCalledTimes(1);
    } finally {
      abort.abort();
      clock.mockRestore();
    }
  });

  it.each([
    ['confirm', { type: 'confirm', title: '删除？' }],
    ['approval', { type: 'select', title: '执行？', purpose: 'approval', options: [{ label: '批准', value: 'yes' }, { label: '拒绝', value: 'no' }] }],
  ] as const)('asks a %s prompt again when the typed number labels another live keyboard', async (_name, request) => {
    for (const [content, mentioned] of [['1', false], ['2', false], ['@bot 1', true]] as const) {
      const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
      const interactions = new RuntimeInteractionCoordinator(router);
      const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'private' as const, id: 'alice' };
      const reply = vi.fn(async () => ({ status: 'sent' as const }));
      const message = new Message({ conversation, content, mentioned, sender: { id: 'alice' } }, { generation: 1, reply });
      const abort = new AbortController();
      try {
        // An AI quick reply and another member's prompt: neither payload nor position may answer the prompt.
        router.rememberFallback(conversation, 1, { '1': 'zhin:ask:other:0', '2': '确认' });
        const settled = vi.fn();
        interactions.create(message).ask({ ...request, signal: abort.signal } as never).then(settled, () => {});
        await vi.waitFor(() => expect(interactions.resolveClaim(message)).toBe(true));
        await vi.waitFor(() => expect(reply.mock.calls.length).toBeGreaterThan(1));
        expect(settled).not.toHaveBeenCalled();
      } finally { abort.abort(); }
    }
  });

  it.each([
    ['confirm', { type: 'confirm', title: '删除？' }],
    ['approval', { type: 'select', title: '执行？', purpose: 'approval', options: [{ label: '批准', value: 'yes' }, { label: '拒绝', value: 'no' }] }],
  ] as const)('a number on a live game card never answers a %s prompt', async (_name, request) => {
    // Sent after a card with 1–3, the prompt prints 4 and 5; a later card takes the numbers it repeats.
    for (const [gameCard, content, answered] of [['before', '1', false], ['before', '4', true], ['after', '1', false], ['after', '+1', false], ['after', '1。', false], ['none', '1', true],
      ['before', '+4', true], ['before', '@Zhin Bot 1', false], ['after', '1 @bot', false], ['after', 'ttt 1', false], ['before', '@Zhin Bot 4', true], ['ended', '1', true],
      // The next turn no longer shows 1 (its square is taken); a move sent just before it still names the game's 1.
      ['before-moved', '1', false], ['before-moved', '4', true], ['after-moved', '1', false], ['after-ended', '1', false],
      // The game ended and began again on the same card, which now shows fewer numbers.
      ['after-ended-restarted', '1', false],
      // Native buttons: the prompt printed no numbers of its own.
      ['after-ended-native', '1', false], ['native', '1', true]] as const) {
      const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
      const interactions = new RuntimeInteractionCoordinator(router);
      const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
      const reply = vi.fn(async (content: unknown) => {
        const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
        if (payloads.length && !gameCard.endsWith('native')) router.rememberFallback(conversation, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload])));
        return { status: 'sent' as const };
      });
      const mentioned = content.includes('@');
      const message = new Message({ conversation, content, sender: { id: 'alice' }, mentioned,
        ...(mentioned ? { segments: [{ type: 'mention', data: { target: 'bot' } }, { type: 'text', data: { text: ` ${content.replace(/@Zhin Bot|@bot/u, '').trim()} ` } }] } : {}) },
      { generation: 1, reply });
      const abort = new AbortController();
      try {
        const settled = vi.fn();
        if (gameCard.startsWith('before') || gameCard === 'ended') router.rememberOwnNumbers(conversation, ['1', '2', '3'], 'rps:s1', 'bob');
        if (gameCard === 'ended') router.rememberOwnNumbers(conversation, [], 'rps:s1', 'alice');
        if (gameCard === 'before-moved') router.rememberOwnNumbers(conversation, ['2', '3'], 'rps:s1', 'alice');
        interactions.create(message).ask({ ...request, signal: abort.signal } as never).then(settled, () => {});
        await vi.waitFor(() => expect(reply).toHaveBeenCalled());
        if (gameCard.startsWith('after')) router.rememberOwnNumbers(conversation, ['1', '2', '3'], 'rps:s1', 'bob');
        if (gameCard === 'after-moved') router.rememberOwnNumbers(conversation, ['2', '3'], 'rps:s1', 'alice');
        if (gameCard.startsWith('after-ended')) router.rememberOwnNumbers(conversation, [], 'rps:s1', 'alice');
        if (gameCard === 'after-ended-restarted') router.rememberOwnNumbers(conversation, ['2', '3'], 'rps:s1', 'alice');
        await vi.waitFor(() => expect(interactions.resolveClaim(message)).toBe(true));
        if (answered) await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(request.type === 'confirm' ? true : 'yes'));
        else {
          await vi.waitFor(() => expect(reply.mock.calls.length).toBeGreaterThan(1));
          expect(settled).not.toHaveBeenCalled();
        }
      } finally { abort.abort(); }
    }
  });

  it('sends the prompt again with free numbers each time a game card takes them over', async () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    let numbers: string[] = [];
    let cards = 0;
    const reply = vi.fn(async (content: unknown) => {
      const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
      if (payloads.length) {
        cards += 1;
        numbers = Object.keys(router.rememberFallback(conversation, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload]))));
      }
      return { status: 'sent' as const };
    });
    const say = (content: string) => interactions.resolveClaim(new Message({ conversation, content, sender: { id: 'alice' } }, { generation: 1, reply }));
    const answer = interactions.create(new Message({ conversation, content: '', sender: { id: 'alice' } }, { generation: 1, reply }))
      .ask({ type: 'confirm', title: '删除？' });
    await vi.waitFor(() => expect(cards).toBe(1));
    for (let round = 2; round <= 5; round += 1) {
      router.rememberOwnNumbers(conversation, numbers, 'rps:s1', 'bob');
      await vi.waitFor(() => expect(say(numbers[0]!)).toBe(true));
      await vi.waitFor(() => expect(cards).toBe(round));
    }
    await vi.waitFor(() => expect(say(numbers[0]!)).toBe(true));
    await expect(answer).resolves.toBe(true);
  });

  it.each(['zhin:ask:other:0', '继续'])('answers a list that prints its own numbers while another keyboard holds them (%s)', async (held) => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    const message = new Message({ conversation, content: '1', sender: { id: 'alice' } }, { generation: 1, reply: vi.fn(async () => ({ status: 'sent' as const })) });
    router.rememberFallback(conversation, 1, { '1': held });
    const answer = interactions.create(message).ask({ type: 'select', title: '选', options: [{ label: 'A', value: 'a', description: 'first' }, { label: 'B', value: 'b', description: 'second' }] });
    await vi.waitFor(() => expect(interactions.resolveClaim(message)).toBe(true));
    await expect(answer).resolves.toBe('a');
  });

  it('gives a text prompt the typed number itself, not the option of another live keyboard', async () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'private' as const, id: 'alice' };
    const message = new Message({ conversation, content: '2', sender: { id: 'alice' } }, { generation: 1, reply: vi.fn(async () => ({ status: 'sent' as const })) });
    router.rememberFallback(conversation, 1, { '2': '确认' });
    const answer = interactions.create(message).ask({ type: 'text', title: '名称' });
    await vi.waitFor(() => expect(interactions.resolveClaim(message)).toBe(true));
    await expect(answer).resolves.toBe('2');
  });

  it('clears numbered text fallbacks after an interaction times out so later group messages are never hijacked as expired', async () => {
    vi.useFakeTimers();
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    const sent: unknown[] = [];
    const reply = vi.fn(async (content: unknown) => {
      sent.push(content);
      const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
      if (payloads.length) {
        router.rememberFallback(conversation, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload])));
      }
      return { status: 'sent' as const };
    });
    try {
      const asked = interactions.create({
        conversation,
        generation: 1,
        sender: { id: 'owner' },
        $reply: reply,
      }).ask({
        type: 'select',
        title: '操作确认',
        answeredBy: 'anyone',
        timeout: 1_000,
        options: [
          { label: '拒绝', value: 'deny' },
          { label: '允许一次', value: 'once' },
        ],
      });
      const settled = asked.catch(error => error);
      await vi.advanceTimersByTimeAsync(1_200);
      expect(await settled).toMatchObject({ name: 'UserInteractionTimeoutError' });

      // Immediately after timeout AND 30 minutes later, an unrelated user typing "1" in the group
      // must NOT be hijacked with "交互已过期或不可用，请重新发起。".
      for (const delayMs of [1_000, 30 * 60_000]) {
        vi.advanceTimersByTime(delayMs);
        const bystanderReply = vi.fn(async () => ({ status: 'sent' as const }));
        const bystanderMessage = new Message(
          { conversation, content: '1', sender: { id: 'bystander' } },
          { generation: 1, reply: bystanderReply },
        );
        await expect(interactions.dispatch(bystanderMessage)).resolves.toBe(false);
        expect(bystanderReply).not.toHaveBeenCalled();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores bare numeric messages in group chats when checking expired fallbacks', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const router = new RuntimeInteractiveRouter(100);
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    const reply = vi.fn(async () => ({ status: 'sent' as const }));
    const groupNumberMessage = new Message(
      { conversation, content: '1', sender: { id: 'alice' } },
      { generation: 1, reply },
    );
    try {
      router.rememberFallback(conversation, 1, { '1': 'old:button:action' });
      clock.mockReturnValue(1100);
      await expect(interactions.dispatch(groupNumberMessage)).resolves.toBe(false);
      expect(reply).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
  it('numbers the next confirmation card from 1 once the previous one was answered (#1250 b90)', async () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'private' as const, id: 'alice' };
    const labels: Record<string, string>[] = [];
    // Stands in for the outbound renderer: each delivered card's buttons become numbered text fallbacks.
    const reply = vi.fn(async (content: unknown) => {
      const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
      if (payloads.length) labels.push(router.rememberFallback(conversation, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload]))));
      return { status: 'sent' as const };
    });
    const message = (content: string) => new Message({ conversation, content, sender: { id: 'alice' } }, { generation: 1, reply });
    const abort = new AbortController();
    try {
      const ask = () => interactions.create(message('go')).ask({
        type: 'select', title: '确认', options: [{ label: '允许', value: 'yes' }, { label: '拒绝', value: 'no' }], signal: abort.signal,
      });
      for (let card = 0; card < 3; card += 1) {
        const answer = ask();
        await vi.waitFor(() => expect(labels).toHaveLength(card + 1));
        expect(Object.keys(labels[card]!)).toEqual(['1', '2']);
        await vi.waitFor(() => expect(interactions.resolveClaim(message('1'))).toBe(true));
        await expect(answer).resolves.toBe('yes');
      }
      // Two cards waiting at once never share a number.
      const first = ask().catch(error => error);
      await vi.waitFor(() => expect(labels).toHaveLength(4));
      const second = interactions.create(new Message({ conversation, content: 'go', sender: { id: 'bob' } }, { generation: 1, reply }))
        .ask({ type: 'select', title: '确认', options: [{ label: '允许', value: 'yes' }, { label: '拒绝', value: 'no' }], signal: abort.signal })
        .catch(error => error);
      await vi.waitFor(() => expect(labels).toHaveLength(5));
      expect(Object.keys(labels[3]!)).toEqual(['1', '2']);
      expect(Object.keys(labels[4]!)).toEqual(['3', '4']);
      abort.abort();
      await first;
      await second;
    } finally {
      abort.abort();
    }
  });

  it('keeps the card on screen numbered through the reminder phase, so a new card does not reuse its numbers (#1250 b90)', async () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    const labels: Record<string, string>[] = [];
    const texts: string[] = [];
    const reply = vi.fn(async (content: unknown) => {
      const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
      if (payloads.length) labels.push(router.rememberFallback(conversation, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload]))));
      else texts.push(JSON.stringify(content));
      return { status: 'sent' as const };
    });
    const from = (sender: string, content: string) => new Message({ conversation, content, sender: { id: sender } }, { generation: 1, reply });
    const abort = new AbortController();
    const select = { type: 'select' as const, title: '确认', options: [{ label: '允许', value: 'yes' }, { label: '拒绝', value: 'no' }], signal: abort.signal };
    try {
      const alice = interactions.create(from('alice', 'go')).ask(select);
      await vi.waitFor(() => expect(labels).toHaveLength(1));
      // First invalid answer: the card is sent again (and numbered from 1, replacing the first one).
      await vi.waitFor(() => expect(interactions.resolveClaim(from('alice', '9'))).toBe(true));
      await vi.waitFor(() => expect(labels).toHaveLength(2));
      expect(Object.keys(labels[1]!)).toEqual(['1', '2']);
      // Second invalid answer: only a reminder; the second card stays on screen.
      const before = texts.length;
      await vi.waitFor(() => expect(interactions.resolveClaim(from('alice', '9'))).toBe(true));
      await vi.waitFor(() => expect(texts.length).toBeGreaterThan(before));
      expect(labels).toHaveLength(2);
      // A new card for bob in the same conversation continues after alice's visible card.
      const bob = interactions.create(from('bob', 'go')).ask(select).catch(error => error);
      await vi.waitFor(() => expect(labels).toHaveLength(3));
      expect(Object.keys(labels[2]!)).toEqual(['3', '4']);
      // Alice still answers by the number on her card.
      await vi.waitFor(() => expect(interactions.resolveClaim(from('alice', '1'))).toBe(true));
      await expect(alice).resolves.toBe('yes');
      abort.abort();
      await bob;
    } finally {
      abort.abort();
    }
  });

  it('keeps the native buttons of the card on screen answering through the reminder phase (#1250 b90 review)', async () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const interactions = new RuntimeInteractionCoordinator(router);
    const conversation = { endpoint: { adapter: 'test', id: 'main' }, kind: 'private' as const, id: 'alice' };
    const cards: string[][] = [];
    const texts: string[] = [];
    const reply = vi.fn(async (content: unknown) => {
      const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
      if (payloads.length) cards.push(payloads);
      else texts.push(JSON.stringify(content));
      return { status: 'sent' as const };
    });
    const message = (content: string, segments?: Message['segments']) =>
      new Message({ conversation, content, sender: { id: 'alice' }, ...(segments ? { segments } : {}) }, { generation: 1, reply });
    const press = (payload: string) => message('', [{ type: 'action', data: { payload } }]);
    const abort = new AbortController();
    try {
      const answer = interactions.create(message('go')).ask({
        type: 'select', title: '确认', options: [{ label: '允许', value: 'yes' }, { label: '拒绝', value: 'no' }], signal: abort.signal,
      });
      await vi.waitFor(() => expect(cards).toHaveLength(1));
      // First invalid answer: the card is sent again with new actions.
      await vi.waitFor(() => expect(interactions.resolveClaim(message('9'))).toBe(true));
      await vi.waitFor(() => expect(cards).toHaveLength(2));
      expect(cards[1]).not.toEqual(cards[0]);
      // Second invalid answer: a reminder only; the second card stays on screen.
      const before = texts.length;
      await vi.waitFor(() => expect(interactions.resolveClaim(message('9'))).toBe(true));
      await vi.waitFor(() => expect(texts.length).toBeGreaterThan(before));
      expect(cards).toHaveLength(2);
      // The first card was replaced: its button no longer answers.
      expect(interactions.resolveClaim(press(cards[0]![0]!))).toBe(false);
      // The button of the card on screen still answers (it used to be told the question expired).
      await vi.waitFor(() => expect(interactions.resolveClaim(press(cards[1]![1]!))).toBe(true));
      await expect(answer).resolves.toBe('no');
    } finally {
      abort.abort();
    }
  });

  describe('settles the card when the question ends, also when it went out on another conversation key (#1250 b90 review)', () => {
    const source = { endpoint: { adapter: 'test', id: 'main' }, kind: 'group' as const, id: 'room' };
    // The renderer delivered the card on a different conversation key (e.g. a thread of the room).
    const outbound = { ...source, id: 'room-thread' };
    const select = (signal: AbortSignal, extra: Record<string, unknown> = {}) => ({
      type: 'select' as const, title: '确认', options: [{ label: '允许', value: 'yes' }, { label: '拒绝', value: 'no' }], signal, ...extra,
    });
    function fixture() {
      const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
      const interactions = new RuntimeInteractionCoordinator(router);
      const labels: Record<string, string>[] = [];
      const reply = vi.fn(async (content: unknown) => {
        const payloads = [...new Set([...JSON.stringify(content).matchAll(/zhin:ask:[^"\\]+/gu)].map(match => match[0]))];
        if (payloads.length) labels.push(router.rememberFallback(outbound, 1, Object.fromEntries(payloads.map((payload, index) => [String(index + 1), payload]))));
        return { status: 'sent' as const };
      });
      const from = (sender: string, content: string) => new Message({ conversation: source, content, sender: { id: sender } }, { generation: 1, reply });
      // Nothing waits there any more: the next keyboard starts at 1 again.
      const restartsAtOne = () => expect(router.rememberFallback(outbound, 1, { '1': 'probe:a' })).toEqual({ '1': 'probe:a' });
      return { interactions, labels, from, restartsAtOne };
    }

    it('on timeout', async () => {
      const { interactions, labels, from, restartsAtOne } = fixture();
      const abort = new AbortController();
      try {
        const outcome = interactions.create(from('alice', 'go')).ask(select(abort.signal, { timeout: 50 })).catch(error => error);
        await vi.waitFor(() => expect(labels).toHaveLength(1));
        expect((await outcome)?.constructor?.name).toBe('UserInteractionTimeoutError');
        restartsAtOne();
      } finally {
        abort.abort();
      }
    });

    it('on cancel', async () => {
      const { interactions, labels, from, restartsAtOne } = fixture();
      const abort = new AbortController();
      try {
        const outcome = interactions.create(from('alice', 'go')).ask(select(abort.signal)).catch(error => error);
        await vi.waitFor(() => expect(labels).toHaveLength(1));
        await vi.waitFor(() => expect(interactions.resolveClaim(from('alice', '取消'))).toBe(true));
        expect((await outcome)?.constructor?.name).toBe('UserInteractionCancelledError');
        restartsAtOne();
      } finally {
        abort.abort();
      }
    });

    it('when a new question replaces it', async () => {
      const { interactions, labels, from, restartsAtOne } = fixture();
      const abort = new AbortController();
      try {
        const first = interactions.create(from('alice', 'go')).ask(select(abort.signal)).catch(error => error);
        await vi.waitFor(() => expect(labels).toHaveLength(1));
        const second = interactions.create(from('alice', 'again')).ask(select(abort.signal));
        expect((await first)?.constructor?.name).toBe('UserInteractionSupersededError');
        await vi.waitFor(() => expect(labels).toHaveLength(2));
        await vi.waitFor(() => expect(interactions.resolveClaim(from('alice', '允许'))).toBe(true));
        await expect(second).resolves.toBe('yes');
        // Both the replaced card and the answered one are settled.
        restartsAtOne();
      } finally {
        abort.abort();
      }
    });
  });

  async function createInteractionFixture(options: { preferences?: UserLocalePreferences; confirmation?: boolean; detached?: boolean } = {}) {
    const sent: unknown[] = [];
    const events: string[] = [];
    let interactionResult: unknown;
    let interactionError: unknown;
    let question: Promise<unknown> | undefined;
    const commandExecuted = vi.fn();
    const root = rootPluginId();
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'ask',
      source: '/commands/ask.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          commandExecuted(context.locale, context.formatCommand('ask'), context.input?.formatCommand('ask'));
          try {
            question = context.interaction!.ask(options.confirmation ? { type: 'confirm', title: 'Continue?' } : {
              type: 'text',
              title: '个人信息',
              description: '请输入你的名字',
              tip: '将用于后续问候',
            });
            if (options.detached) {
              void question.then(value => { interactionResult = value; }, error => { interactionError = error; });
              return;
            }
            interactionResult = await question;
          } catch (e) {
            interactionError = e;
            throw e;
          }
          return `你好 ${interactionResult}`;
        },
      }),
    });
    const slots = [adapter, command];
    let base = baseState(slots);
    if (options.preferences) base = { ...base, resources: new Map([[root, new Map([
      ...base.resources.get(root)!, [userLocalePreferencesToken.id, options.preferences],
    ])]]) };
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();
    return {
      im,
      sent,
      events,
      commandExecuted,
      store,
      adapters,
      getQuestion: () => question,
      getResult: () => interactionResult,
      getError: () => interactionError,
    };
  }

  function incomingMessage(content: string, sender = 'user-1') {
    const root = rootPluginId();
    return {
      conversation: {
        endpoint: { id: String(capabilityId(root, adapterFeatureId, 'memory')), adapter: 'memory' },
        kind: 'group' as const,
        id: 'room-1',
      },
      content,
      sender: { id: sender },
    };
  }

  it('pins confirmation language while a personal preference changes, then uses it for the next operation', async () => {
    let locale: 'en' | 'zh-CN' = 'en';
    const preferences: UserLocalePreferences = { get: async () => locale, set: async (_endpoint, _sender, value) => { locale = value; } };
    const { im, sent, commandExecuted, getResult, store } = await createInteractionFixture({ preferences, confirmation: true });
    try {
      const first = receive(im, incomingMessage('/ask'));
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(JSON.stringify(sent[0])).toContain('Confirm');
      expect(commandExecuted).toHaveBeenLastCalledWith('en', '/ask', '/ask');
      locale = 'zh-CN';
      await receive(im, incomingMessage('也许'));
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1));
      expect(getResult()).toBeUndefined();
      // The prompt keeps its language (the hint stays English) …
      expect(JSON.stringify(sent.at(-1))).toContain('Choose confirm or cancel');
      // … while its answers are not tied to it (#1250 第 74 批): a Chinese 确认 confirms an English prompt.
      await receive(im, incomingMessage('确认'));
      await first;
      expect(getResult()).toBe(true);
      const beforeSecond = sent.length;
      const second = receive(im, incomingMessage('/ask'));
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(beforeSecond));
      expect(commandExecuted).toHaveBeenLastCalledWith('zh-CN', '/ask', '/ask');
      expect(JSON.stringify(sent.at(-1))).toContain('取消');
      await receive(im, incomingMessage('取消'));
      await second;
      expect(getResult()).toBe(false);
    } finally { await store.close(); }
  });

  it('text interaction 应发送提示并等待用户输入后返回', async () => {
    const { im, sent, getResult } = await createInteractionFixture();

    const commandPromise = receive(im, incomingMessage('/ask'));

    await vi.waitFor(() => {
      expect(sent.length).toBeGreaterThanOrEqual(1);
    });
    expect(sent[0]).toEqual(expect.objectContaining({
      payload: [{
        type: 'text',
        data: { text: '个人信息\n\n请输入你的名字\n\n💡 将用于后续问候' },
      }],
    }));

    const answerResult = await receive(im, incomingMessage('张三'));
    expect(answerResult.matched).toBe(true);
    expect(answerResult.command).toBe('interaction');

    const result = await commandPromise;
    expect(result.matched).toBe(true);
    expect(result.command).toBe('ask');
    expect(getResult()).toBe('张三');
  });

  it('keeps the prompt and its answer out of conversation context, but not the result', async () => {
    const { im, sent } = await createInteractionFixture();
    const withId = (content: string, id: string) => {
      const input = incomingMessage(content);
      return { ...input, message: { conversation: input.conversation, id } };
    };
    const commandPromise = receive(im, withId('/ask', 'm-ask'));
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(1));
    await receive(im, withId('张三', 'm-answer'));
    await commandPromise;
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(2));
    const context = await im.readConversationContext(incomingMessage('').conversation, 'test', Number.MAX_SAFE_INTEGER, 50);
    expect(context.blocks.map(block => block.text)).toEqual([
      'user-1 (user-1) [message_id="m-ask"]: /ask',
      'You (this bot) [message_id="sent-2"]: 你好 张三',
    ]);
  });

  it('keeps an actual captured question answerable when HMR retains its owner and Endpoint', async () => {
    const { im, sent, store } = await createInteractionFixture();
    const pending = receive(im, incomingMessage('/ask')).catch(error => error);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    store.commit(0, { snapshot: store.current, dispose() {} });
    await expect(receive(im, incomingMessage('wrong participant', 'user-2'))).resolves.toMatchObject({ matched: false });
    expect(sent).toHaveLength(1);
    await expect(receive(im, incomingMessage('new generation answer'))).resolves.toMatchObject({ matched: true });
    await expect(pending).resolves.toMatchObject({ matched: true });
    expect(JSON.stringify(sent)).toContain('你好 new generation answer');
    await store.close();
  });

  it('retains a detached question after its command frame finishes and releases the old snapshot after answering', async () => {
    const f = await createInteractionFixture({ detached: true });
    let disposed = false;
    f.store.commit(0, { snapshot: f.store.current, dispose: () => { disposed = true; } });
    await receive(f.im, incomingMessage('/ask'));
    await vi.waitFor(() => expect(f.im.readPendingInteraction(incomingMessage('').conversation, 'user-1', 1)).toBeDefined());
    f.store.commit(1, { snapshot: f.store.current, dispose() {} });
    expect(disposed).toBe(false);
    const conversation = incomingMessage('').conversation;
    expect(f.im.readPendingInteraction(conversation, 'user-1', 2)).toMatchObject({ generation: 1, subjectId: 'user-1' });
    expect(f.im.readPendingInteraction({ ...conversation, threadId: 'another-topic' }, 'user-1', 2)).toBeUndefined();
    expect(f.im.readPendingInteraction({ ...conversation, endpoint: { ...conversation.endpoint, id: 'another-account' } }, 'user-1', 2)).toBeUndefined();
    await expect(receive(f.im, incomingMessage('wrong participant', 'other'))).resolves.toMatchObject({ matched: false });
    await expect(receive(f.im, incomingMessage('retained answer'))).resolves.toMatchObject({ matched: true });
    await expect(f.getQuestion()).resolves.toBe('retained answer');
    expect(f.getResult()).toBe('retained answer');
    await vi.waitFor(() => expect(disposed).toBe(true));
    await f.store.close();
  });

  // cubic #1447: the Console listing reads under the current snapshot, like the inbound runtime does.
  it('does not list a detached question once its plugin node was replaced by a reload', async () => {
    const f = await createInteractionFixture({ detached: true });
    f.store.commit(0, { snapshot: f.store.current, dispose() {} });
    await receive(f.im, incomingMessage('/ask'));
    const conversation = incomingMessage('').conversation;
    await vi.waitFor(() => expect(f.im.listPendingInteractions(conversation, 1)).toHaveLength(1));
    const current = f.store.current;
    const tree = new Map([...current.tree].map(([id, node]) => [id, { ...node }]));
    f.store.commit(1, { snapshot: { ...current, tree }, dispose() {} });
    expect(f.im.listPendingInteractions(conversation, 2)).toEqual([]);
    expect(f.im.readPendingInteraction(conversation, 'user-1', 2)).toBeUndefined();
    await expect(receive(f.im, incomingMessage('stale answer'))).resolves.toMatchObject({ matched: false });
    await f.store.close();
  });

  // cubic #1451: an attached Root that refuses a lease accepts no answer, so nothing is listed as answerable.
  it('lists no prompt while the attached Root refuses a lease', async () => {
    const f = await createInteractionFixture({ detached: true });
    await receive(f.im, incomingMessage('/ask'));
    const conversation = incomingMessage('').conversation;
    await vi.waitFor(() => expect(f.im.listPendingInteractions(conversation, 0)).toHaveLength(1));
    const refused = vi.spyOn(f.store, 'acquire').mockImplementation(() => { throw new Error('Root is closed'); });
    expect(f.im.listPendingInteractions(conversation, 0)).toEqual([]);
    expect(f.im.readPendingInteraction(conversation, 'user-1', 0)).toBeUndefined();
    refused.mockRestore();
    expect(f.im.listPendingInteractions(conversation, 0)).toHaveLength(1);
    await f.store.close();
  });

  it.each(['account', 'root'] as const)('cancels a detached question on explicit %s stop and releases its captured work', async scope => {
    const f = await createInteractionFixture({ detached: true, confirmation: true });
    await receive(f.im, incomingMessage('/ask'));
    await vi.waitFor(() => expect(f.im.readPendingInteraction(incomingMessage('').conversation, 'user-1', 0)).toBeDefined());
    const rejected = expect(f.getQuestion()).rejects.toBeInstanceOf(Error);
    const closing = scope === 'root' ? f.store.close() : f.adapters.stop();
    await rejected; await closing;
    expect(f.im.readPendingInteraction(incomingMessage('').conversation, 'user-1', 0)).toBeUndefined();
    expect(f.sent).toHaveLength(1);
    await f.adapters.stop(); await f.store.close();
  });

  it('interaction 应仅匹配同一用户同一频道的消息', async () => {
    const { im, sent } = await createInteractionFixture();

    receive(im, incomingMessage('/ask'));

    await vi.waitFor(() => {
      expect(sent.length).toBeGreaterThanOrEqual(1);
    });

    const otherUserResult = await receive(im, incomingMessage('李四', 'user-2'));
    expect(otherUserResult.matched).toBe(false);
  });

  it('consumes pending interaction replies before message.receive handlers can re-enter', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    const handled = vi.fn();
    let answer: unknown;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const handler = createCapabilitySlot({
      owner: root,
      feature: handlerFeatureId,
      localName: 'message/receive',
      source: '/handlers/message/receive.ts',
      definition: defineHandler({
        event: 'message.receive',
        async handle() {
          handled();
          answer = await this.interaction!.ask({ type: 'text', title: '请回复' });
        },
      }),
    });
    const slots = [adapter, handler];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const store = new SnapshotStore({
      ...base,
      projections: new Map<FeatureId, unknown>([
        [adapterFeatureId, adapters],
        [handlerFeatureId, new HandlerIndex([handler], view)],
      ]),
    });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    const initial = receive(im, incomingMessage('start'));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await expect(receive(im, incomingMessage('完成'))).resolves.toMatchObject({
      matched: true,
      command: 'interaction',
    });
    await initial;
    expect(answer).toBe('完成');
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('interaction 超时时 reject 并回复超时消息', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    let interactionError: unknown;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'ask',
      source: '/commands/ask.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          try {
            await context.interaction!.ask({
              type: 'text', title: '请输入', timeout: 50, timeoutText: '等太久了',
            });
          } catch (e) {
            interactionError = e;
          }
          return '完成';
        },
      }),
    });
    const slots = [adapter, command];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    await receive(im, incomingMessage('/ask'));

    expect(interactionError).toBeInstanceOf(Error);
    expect((interactionError as Error).message).toBe('等太久了');
    expect(sent.some((s: any) => (
      Array.isArray(s.payload)
      && s.payload.some((segment: any) => segment.type === 'text' && segment.data?.text.includes('等太久了'))
    ))).toBe(true);
  });

  it('number interaction 应解析数字', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    let interactionResult: unknown;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'age',
      source: '/commands/age.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          interactionResult = await context.interaction!.ask({ type: 'number', title: '你几岁' });
          return `${interactionResult}`;
        },
      }),
    });
    const slots = [adapter, command];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    const commandPromise = receive(im, incomingMessage('/age'));
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThanOrEqual(1); });

    await receive(im, incomingMessage('25'));
    await commandPromise;
    expect(interactionResult).toBe(25);
  });

  it('confirm interaction 应判定确认条件', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    let interactionResult: unknown;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'confirm',
      source: '/commands/confirm.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          interactionResult = await context.interaction!.ask({ type: 'confirm', title: '确认删除？' });
          return interactionResult ? '已删除' : '已取消';
        },
      }),
    });
    const slots = [adapter, command];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    const commandPromise = receive(im, incomingMessage('/confirm'));
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThanOrEqual(1); });

    expect(sent[0]).toEqual(expect.objectContaining({
      payload: [
        expect.objectContaining({ type: 'text' }),
        expect.objectContaining({
          type: 'text',
          data: { text: '\n也可以直接回复对应内容。\n1. 确认\n2. 取消' },
        }),
      ],
    }));

    // This Endpoint declares text fallback. A fabricated callback value is not
    // evidence of a current native button; answer the actual displayed choice.
    await receive(im, incomingMessage('1'));
    await commandPromise;
    expect(interactionResult).toBe(true);

    const sentBeforeSecondRun = sent.length;
    const cancelledCommand = receive(im, incomingMessage('/confirm'));
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThan(sentBeforeSecondRun); });

    await receive(im, incomingMessage('no'));
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(sentBeforeSecondRun + 1));
    // Chinese flows no longer accept English text. The localized answer still cancels.
    await receive(im, incomingMessage('取消'));
    await cancelledCommand;
    expect(interactionResult).toBe(false);
  });

  it('interaction.sequence 应连续收集类型化结论并恢复原命令节点', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    let sequenceResult: Readonly<{
      name: string;
      environment: 'development' | 'production';
      confirmed: boolean;
    }> | undefined;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'environment',
      source: '/commands/environment.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          sequenceResult = await context.interaction!.sequence({
            title: '部署向导',
            description: '请完成三个步骤。',
            tip: '结果会在最后一步后一次性返回。',
            steps: [
              { id: 'name', type: 'text', title: '请输入发布名称', minLength: 2 },
              {
                id: 'environment',
                type: 'select',
                title: '请选择部署环境',
                options: [
                  { label: '开发环境', value: 'development' as const },
                  { label: '生产环境', value: 'production' as const },
                ],
              },
              { id: 'confirmed', type: 'confirm', title: '确认发布？' },
            ],
          });
          return sequenceResult.environment;
        },
      }),
    });
    const slots = [adapter, command];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    const commandPromise = receive(im, incomingMessage('/environment'));
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThanOrEqual(1); });

    store.commit(0, { snapshot: store.current, dispose() {} });
    const firstAnswer = await receive(im, incomingMessage('正式发布'));
    expect(firstAnswer).toMatchObject({ matched: true, command: 'interaction' });
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThanOrEqual(2); });

    const secondAnswer = await receive(im, incomingMessage('2'));
    expect(secondAnswer).toMatchObject({ matched: true, command: 'interaction' });
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThanOrEqual(3); });

    const thirdAnswer = await receive(im, incomingMessage('确认'));
    expect(thirdAnswer).toMatchObject({ matched: true, command: 'interaction' });
    await commandPromise;
    expect(sequenceResult).toEqual({
      name: '正式发布',
      environment: 'production',
      confirmed: true,
    });
    await store.close();
  });

  it('confirm interaction 在 signal abort 后应 fail closed 且不使用 default', async () => {
    const root = rootPluginId();
    const sent: unknown[] = [];
    let interactionError: unknown;
    const adapter = createCapabilitySlot({
      owner: root,
      feature: adapterFeatureId,
      localName: 'memory',
      source: '/adapters/memory.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: () => new InteractionAdapter(sent),
      }),
    });
    const command = createCapabilitySlot({
      owner: root,
      feature: commandFeatureId,
      localName: 'abort-confirm',
      source: '/commands/abort-confirm.ts',
      definition: defineCommand<{}, SendContent, Message>({
        async execute(context) {
          const ac = new AbortController();
          const pending = context.interaction!.ask({
            type: 'confirm', title: '确认删除？', signal: ac.signal, default: false,
          });
          ac.abort();
          try {
            await pending;
          } catch (error) {
            interactionError = error;
          }
          return '已终止';
        },
      }),
    });
    const slots = [adapter, command];
    const base = baseState(slots);
    const view = createSnapshotView(0, base);
    const adapters = await AdapterIndex.create([adapter], view, new AbortController().signal);
    const projections = new Map<FeatureId, unknown>([
      [adapterFeatureId, adapters],
      [commandFeatureId, new CommandIndex([command], view)],
    ]);
    const store = new SnapshotStore({ ...base, projections });
    const im = new ImRuntime();
    im.attach(store);
    fixtureStores.set(im, store);
    await adapters.start();
    adapters.open();

    await expect(receive(im, incomingMessage('/abort-confirm'))).resolves.toMatchObject({
      matched: true,
    });
    expect(interactionError).toBeInstanceOf(Error);
    await expect(receive(im, incomingMessage('yes'))).resolves.toMatchObject({
      matched: false,
    });
  });

  it('initial interaction delivery failure rejects immediately without claiming later input', async () => {
    const { im } = await createInteractionFixture();
    const incoming = incomingMessage('start');
    const message = new Message(
      { conversation: incoming.conversation, content: incoming.content, sender: { id: 'user-1' } },
      {
        generation: 1,
        reply: async () => ({
          status: 'rejected' as const,
          failure: { code: 'policy_denied', message: 'not delivered' },
        }),
      },
    );
    const interaction = im.createInteraction(message)!;

    await expect(interaction.ask({ type: 'text', title: '请输入' }))
      .rejects.toThrow(/delivery/i);
    await expect(receive(im, incomingMessage('后续消息'))).resolves.toMatchObject({ matched: false });
  });

  it('keeps same-user interaction claims isolated by canonical thread identity', async () => {
    const { im, store } = await createInteractionFixture();
    const endpoint = im.endpoints.list()[0]!.endpoint;
    const createThreadMessage = (threadId: string) => new Message(
      {
        conversation: { ...incomingMessage('start').conversation, endpoint, threadId },
        content: 'start',
        sender: { id: 'user-1' },
      },
      { generation: store.current.generation, reply: async () => ({ status: 'sent' as const }) },
    );
    const threadOne = im.createInteraction(createThreadMessage('thread-1'))!;
    const threadTwo = im.createInteraction(createThreadMessage('thread-2'))!;
    const first = threadOne.ask({ type: 'text', title: '线程一' });
    const second = threadTwo.ask({ type: 'text', title: '线程二' });
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    await expect(receive(im, {
      ...incomingMessage('无关线程'), conversation: { ...incomingMessage('无关线程').conversation, threadId: 'thread-other' },
    })).resolves.toMatchObject({ matched: false });

    await expect(receive(im, {
      ...incomingMessage('答案二'),
      conversation: { ...incomingMessage('答案二').conversation, threadId: 'thread-2' },
    })).resolves.toMatchObject({ matched: true, command: 'interaction' });
    await expect(second).resolves.toBe('答案二');

    await expect(receive(im, {
      ...incomingMessage('答案一'),
      conversation: { ...incomingMessage('答案一').conversation, threadId: 'thread-1' },
    })).resolves.toMatchObject({ matched: true, command: 'interaction' });
    await expect(first).resolves.toBe('答案一');
  });

  it('createInteraction(bind.subjectId) 只接受该用户的回复', async () => {
    const { im, store } = await createInteractionFixture();
    const incoming = incomingMessage('start', 'user-1');
    incoming.conversation.endpoint = im.endpoints.list()[0]!.endpoint;
    const delivered: string[] = [];
    const message = new Message(
      {
        conversation: incoming.conversation,
        content: incoming.content,
        sender: { id: 'user-1' },
        metadata: Object.freeze({}),
        message: { conversation: incoming.conversation, id: 'm-ask' },
        endpointId: 'memory',
      },
      {
        generation: store.current.generation,
        reply: async (content) => {
          delivered.push(String(content));
          return { status: 'sent' as const };
        },
      },
    );
    const interaction = im.createInteraction(message, { subjectId: 'master-1' });
    expect(interaction).toBeDefined();
    const pending = interaction!.ask({ type: 'confirm', title: '请 master 确认' });
    await vi.waitFor(() => { expect(delivered.length).toBeGreaterThanOrEqual(1); });
    await expect(receive(im, incomingMessage('yes', 'user-1'))).resolves.toMatchObject({ matched: false });
    await expect(receive(im, incomingMessage('确认', 'master-1'))).resolves.toMatchObject({
      matched: true,
      command: 'interaction',
    });
    await expect(pending).resolves.toBe(true);
  });
});

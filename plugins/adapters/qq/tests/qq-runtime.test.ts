import { qqFixture } from './fixture.js';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { platformStandingOf } from '@zhin.js/core';
import { checkBuiltinPermit, toPermissionSubject } from '@zhin.js/permission';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { httpHostToken } from '@zhin.js/host-http';
import { createHttpHost } from '@zhin.js/host-http/node';
import { outboundMessageToken, sideEventGatewayToken, type OutboundMessageService } from '@zhin.js/core/runtime';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import defineQqAdapter from '../adapters/qq/index.js';
import {
  QqWebsocketEndpoint,
  QqHttpEndpoint,
  type QqBotTransport,
} from '../src/endpoint.js';
import {
  formatInboundContent,
  formatOutboundText,
  resolveOutboundMessageId,
  resolveQqConfig,
  type QqInboundMessage,
} from '../src/protocol.js';
import { formatOutbound, type QqOutboundMessage } from '../src/outbound.js';
import { stopQqOfficialBot } from '../src/ws.js';
import type { Bot } from 'qq-official-bot';

const adapterFeature = featureId('zhin.adapter');

it('keeps the canonical quote and image probe intact in QQ outbound wire segments', () => {
  expect(formatOutbound([
    { type: 'reply', data: { message_id: 'source-message' } },
    { type: 'text', data: { text: 'probe' } },
    { type: 'image', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } },
  ])).toEqual([{ type: 'reply', data: { id: 'source-message' } }, 'probe', { type: 'image', data: { file: 'base64://aGk=' } }]);
});

it.each(['websocket', 'middleware'])('does not falsely confirm an unavailable QQ recall in %s mode', async mode => {
  const bot = { ...createMockBot(), middleware: vi.fn(async () => undefined) };
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  const id = capabilityId(rootPluginId(), adapterFeature, 'qq');
  const endpoint = mode === 'websocket'
    ? await qqFixture(() => new QqWebsocketEndpoint({id,
config: baseConfig}), () => bot)
    : await qqFixture(() => new QqHttpEndpoint({id,
http,
config: { ...baseConfig, mode: 'middleware', webhookPath: '/qq/webhook' }}), () => bot);
  try {
    await endpoint.start();
    Object.defineProperty(endpoint.endpoint, 'recallGroupMessage', { value: undefined, writable: true, configurable: true });
    await expect(endpoint.endpoint.recallMessage('group-group-1:sent-1')).rejects.toMatchObject({ code: 'recall_unsupported', disposition: 'not_sent' });
    const recall = vi.fn(async () => undefined);
    Object.assign(endpoint.endpoint, { recallGroupMessage: recall });
    await endpoint.endpoint.recallMessage('group-group-1:sent-1');
    expect(recall).toHaveBeenCalledWith('group-1', 'sent-1');
    expect(recall.mock.contexts[0]).toBe(endpoint.endpoint);
    await expect(endpoint.endpoint.recallMessage('group-group-1:')).rejects.toMatchObject({ code: 'invalid_message_id' });
  } finally { await endpoint.stop(); await http.close(); }
});

const baseConfig = resolveQqConfig({
  id: 'test-qq-bot',
  appid: 'app-1',
  secret: 'secret-1',
  mode: 'websocket',
}) as ReturnType<typeof resolveQqConfig> & { mode: 'websocket' };

function textMessage(overrides: Partial<QqInboundMessage> = {}): QqInboundMessage {
  return {
    id: 'msg-1',
    content: 'hello',
    channelKind: 'group',
    channelId: 'group-1',
    authorId: 'user-1',
    authorName: 'alice',
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

function createMockBot(): QqBotTransport & {
  sent: Array<{ kind: string; id: string; message: QqOutboundMessage }>;
  emit(event: string, ...args: unknown[]): void;
} {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const sent: Array<{ kind: string; id: string; message: QqOutboundMessage }> = [];

  return {
    api: {} as Bot,
    sent,
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    removeAllListeners: vi.fn(() => {
      listeners.clear();
    }),
    emit(event: string, ...args: unknown[]) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
    sendPrivateMessage: vi.fn(async (id: string, message: QqOutboundMessage) => {
      sent.push({ kind: 'private', id, message });
      return { id: `sent-${sent.length}` };
    }),
    sendGroupMessage: vi.fn(async (id: string, message: QqOutboundMessage) => {
      sent.push({ kind: 'group', id, message });
      return { id: `sent-${sent.length}` };
    }),
    sendGuildMessage: vi.fn(async (id: string, message: QqOutboundMessage) => {
      sent.push({ kind: 'channel', id, message });
      return { id: `sent-${sent.length}` };
    }),
    sendDirectMessage: vi.fn(async (id: string, message: QqOutboundMessage) => {
      sent.push({ kind: 'direct', id, message });
      return { id: `sent-${sent.length}` };
    }),
    guildService: { getList: vi.fn(async () => [{ id: 'guild-1', name: 'Guild' }]), getRoles: vi.fn(async () => [{ id: 'role-1', name: 'Admin' }]) },
    channelService: { getList: vi.fn(async () => [{ id: 'chan-1', name: 'general' }]), getInfo: vi.fn(async (id: string) => ({ id, name: 'general' })) },
    memberService: { getGuildMemberInfo: vi.fn(async () => ({ user: { id: 'user-1' } })) },
  };
}

afterEach(() => {
});

describe.each(['websocket', 'middleware'] as const)('QQ %s startup isolation with the actual Bot and Session', mode => {
  async function fixture() {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    const oldBot = { ...createMockBot(), middleware: vi.fn(async () => undefined) };
    const newBot = { ...createMockBot(), middleware: vi.fn(async () => undefined) };
    const factory = vi.fn().mockReturnValueOnce(oldBot).mockReturnValue(newBot);
    const receive = vi.fn(async () => undefined);
    const create = () => qqFixture(() => mode === 'websocket'
      ? new QqWebsocketEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'qq'), config: baseConfig })
      : new QqHttpEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'qq'), http,
        config: { ...baseConfig, mode: 'middleware', webhookPath: '/qq/webhook' } }), factory, { receive });
    return { endpoint: await create(), create, oldBot, newBot, factory, receive, http };
  }
  it.each(['resolve', 'reject'] as const)('ignores late receiver startup %s after stop and a fresh incarnation', async result => {
    const f = await fixture(); let endpoint = f.endpoint;
    let finish!: () => void; let fail!: (error: Error) => void;
    f.oldBot.start = vi.fn(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; }));
    const starting = expect(endpoint.start()).rejects.toMatchObject({ code: 'inactive' });
    await vi.waitFor(() => expect(f.oldBot.start).toHaveBeenCalledTimes(1));
    const previous = endpoint.endpoint;
    await endpoint.stop(); await starting;
    endpoint = await f.create(); await endpoint.start();
    if (result === 'resolve') finish(); else fail(new Error('old SDK failed late'));
    await new Promise(done => setImmediate(done));
    try {
      // Native Session.stop already rejects its readiness promise and fences a late receiver.
      expect(f.oldBot.stop).toHaveBeenCalledTimes(1);
      expect(endpoint.endpoint).not.toBe(previous);
      expect(f.newBot.stop).not.toHaveBeenCalled();
      expect(endpoint.transportState).toBe('open');
    } finally { await endpoint.stop(); await f.http.close(); }
  });
  it('ignores queued native callbacks from the retired SDK incarnation', async () => {
    const f = await fixture(); let endpoint = f.endpoint;
    await endpoint.start(); endpoint.open();
    const callbacks = endpoint.endpoint.listeners('message.group');
    expect(callbacks.length).toBeGreaterThan(0);
    await endpoint.stop(); endpoint = await f.create(); await endpoint.start(); endpoint.open();
    try {
      for (const callback of callbacks) callback({ message_type: 'group', message_id: 'old', group_id: 'g', user_id: 'u', raw_message: 'stale' });
      await new Promise(done => setImmediate(done));
      expect(f.receive).not.toHaveBeenCalled();
    } finally { await endpoint.stop(); await f.http.close(); }
  });
  it('cleans failed startup and its routes before creating a fresh SDK incarnation', async () => {
    const f = await fixture(); let endpoint = f.endpoint;
    const register = f.http.route.bind(f.http), released = vi.fn();
    vi.spyOn(f.http, 'route').mockImplementation((...args) => { const release = register(...args); return () => { released(); release(); }; });
    f.oldBot.start = vi.fn().mockRejectedValue(new Error('SDK authentication failed'));
    try {
      await expect(endpoint.start()).rejects.toThrow('SDK authentication failed');
      expect(f.oldBot.stop).toHaveBeenCalledTimes(1);
      expect(released).toHaveBeenCalledTimes(mode === 'middleware' ? 1 : 0);
      const previous = endpoint.endpoint;
      endpoint = await f.create(); await endpoint.start();
      expect(endpoint.endpoint).not.toBe(previous);
      await endpoint.stop();
      expect(f.newBot.stop).toHaveBeenCalledTimes(1);
      expect(released).toHaveBeenCalledTimes(mode === 'middleware' ? 2 : 0);
    } finally { await endpoint.stop(); await f.http.close(); }
  });
});

describe('qq protocol helpers', () => {
  it('destroys SDK managers before stopping to suppress reconnect', async () => {
    const calls: string[] = [];
    const sessionManager = {
      userClose: false,
      connectionManager: {
        destroy: vi.fn(() => calls.push('connection.destroy')),
      },
      authManager: {
        destroy: vi.fn(() => calls.push('auth.destroy')),
      },
    };
    const bot = {
      sessionManager,
      stop: vi.fn(async () => {
        calls.push('bot.stop');
      }),
    };

    await stopQqOfficialBot(bot);

    expect(sessionManager.userClose).toBe(true);
    expect(calls).toEqual(['connection.destroy', 'bot.stop', 'auth.destroy']);
  });

  it('resolves plugin config with websocket default', () => {
    const resolved = resolveQqConfig({ id: 'qq-bot', appid: 'a', secret: 's' });
    expect(resolved.mode).toBe('websocket');
    expect(resolved.id).toBe('qq-bot');
    if (resolved.mode === 'websocket') {
      expect(resolved.intents).toEqual([
        'GROUP_AND_C2C_EVENT',
        'INTERACTION',
        'GROUP_MEMBER',
        'GUILDS',
        'GUILD_MEMBERS',
        'GUILD_MESSAGE_REACTIONS',
        'DIRECT_MESSAGE',
        'PUBLIC_GUILD_MESSAGES',
      ]);
    }
  });

  it('selects deferred modes when configured', () => {
    expect(resolveQqConfig({ id: 'bot', appid: 'a', secret: 's', mode: 'webhook' }).mode).toBe('webhook');
    expect(resolveQqConfig({ id: 'bot', appid: 'a', secret: 's', mode: 'middleware' }).mode).toBe('middleware');
  });

  it('formats inbound content', () => {
    expect(formatInboundContent(textMessage())).toBe('hello');
  });

  it('formats outbound text and resolves send result ids', () => {
    expect(formatOutboundText('pong')).toBe('pong');
    expect(formatOutboundText([{ type: 'text', data: { text: 'hi' } }])).toBe('hi');
    expect(resolveOutboundMessageId({ id: 'msg-1' })).toBe('msg-1');
    expect(() => resolveOutboundMessageId({
      data: { message_audit: { audit_id: 'audit-1' } },
    })).toThrow('响应缺少消息 ID');
    expect(resolveOutboundMessageId({ data: { id: 'real-message' } })).toBe('real-message');
    expect(() => resolveOutboundMessageId({ code: 40001, message: 'bad' }))
      .toThrow('QQ platform rejected the outbound request (40001)');
  });
});

describe('qq plugin runtime adapter', () => {
  it('isolates two accounts and drops late events from a stopped account', async () => {
    const receives = [vi.fn(async () => ({ matched: false })), vi.fn(async () => ({ matched: false }))];
    const bots = [createMockBot(), createMockBot()];
    const endpoints = await Promise.all(bots.map(async (bot, index) => {
      const gateway = { receive: receives[index]!, send: vi.fn(async () => 'sent') };
      return await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, `qq-${index}`),
config: { ...baseConfig, id: `account-${index}`, appid: `app-${index}` }}), () => bot, gateway, undefined);
    }));
    try {
      await Promise.all(endpoints.map((endpoint) => endpoint.start()));
      endpoints.forEach((endpoint) => endpoint.open());
      endpoints[0]!.endpoint.admit(textMessage({ id: 'first' }));
      await vi.waitFor(() => expect(receives[0]).toHaveBeenCalledTimes(1));
      expect(receives[1]).not.toHaveBeenCalled();
      await endpoints[0]!.stop();
      endpoints[0]!.endpoint.admit(textMessage({ id: 'late' }));
      endpoints[1]!.endpoint.admit(textMessage({ id: 'second' }));
      await vi.waitFor(() => expect(receives[1]).toHaveBeenCalledTimes(1));
      expect(receives[0]).toHaveBeenCalledTimes(1);
      expect(bots[1]!.stop).not.toHaveBeenCalled();
      await endpoints[1]!.send({ conversation: {
        endpoint: { id: 'second', adapter: 'qq' }, kind: 'group', id: 'group-1',
      }, payload: 'reply from second' });
      expect(bots[0]!.sent).toHaveLength(0);
      expect(bots[1]!.sent).toHaveLength(1);
    } finally {
      await Promise.all(endpoints.map((endpoint) => endpoint.stop()));
    }
  });

  it('projects official guild owner / admin role ids as the platform standing', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => createMockBot(), gateway, undefined);
    await endpoint.start();
    endpoint.open();
    const cases: Array<[string[], boolean]> = [[['1', '4'], true], [['1', '2'], true], [['1', '5'], false], [['1'], false]];
    for (const [index, [authorRoles]] of cases.entries()) {
      endpoint.endpoint.admit(textMessage({ id: `m-${index}`, channelKind: 'channel', channelId: 'c1', guildId: 'g1', authorRoles }));
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(index + 1));
    }
    expect(receive.mock.calls.map((call) =>
      checkBuiltinPermit('platform:admin', toPermissionSubject({ ...(call[0] as object), sender: { ...((call[0] as { sender?: object }).sender), platform: platformStandingOf((call[0] as { sender?: unknown }).sender) } }))))
      .toEqual(cases.map(([, expected]) => expected));
    const ownerPayload = receive.mock.calls[0]![0] as { sender: { roles?: string[]; platform: unknown } };
    expect(ownerPayload.sender.roles).toBeUndefined();
    expect(ownerPayload.sender.platform).toEqual({ standing: 'owner', roles: [{ id: '1', name: '普通成员' }, { id: '4', name: '频道主' }] });
    expect((receive.mock.calls[2]![0] as { sender: { platform: unknown } }).sender.platform).toMatchObject({ standing: 'member' });
    await endpoint.stop();
  });

  it('routes admitted messages through OutboundMessageService when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const mock = createMockBot();
    const createBot = () => mock;
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), createBot, gateway, undefined);

    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.admit(textMessage());

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'group-1' }),
      message: expect.objectContaining({ id: 'msg-1' }),
      content: 'hello',
      sender: expect.objectContaining({ id: 'user-1', name: 'alice' }),
    }));

    await endpoint.stop();
    expect(mock.start).toHaveBeenCalled();
    expect(mock.stop).toHaveBeenCalled();
  });

  it('does not admit inbound while closed', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive, send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    endpoint.endpoint.admit(textMessage());
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('sends outbound payloads via QQ APIs', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    const messageId = await endpoint.send({ conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      }, payload: 'pong' });
    expect(messageId).toBe('group-group-1:sent-1');
    expect(mock.sent[0]).toEqual({ kind: 'group', id: 'group-1', message: 'pong' });
    await endpoint.stop();
  });

  it('answers a received message as a passive reply, and sends actively without one', async () => {
    const mock = createMockBot();
    const gateway = { receive: vi.fn(async () => Object.freeze({ matched: false })), send: vi.fn(async () => 'sent') };
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, gateway, undefined);
    await endpoint.start();
    endpoint.open();
    const conversation = { endpoint: { id: 'test-endpoint', adapter: 'test' }, kind: 'group' as const, id: 'group-1' };
    await endpoint.send({ conversation: { ...conversation, id: 'group-2' }, payload: 'no source yet' });
    endpoint.endpoint.admit(textMessage({ id: 'msg-1' }));
    await endpoint.send({ conversation, payload: 'pong' });
    const calls = vi.mocked(mock.sendGroupMessage).mock.calls;
    expect(calls[0]![2]).toBeUndefined();
    expect(calls[1]!.slice(0, 3)).toEqual(['group-1', 'pong', { id: 'msg-1' }]);
    await endpoint.stop();
  });

  it('registers agent endpoint for tools', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    const client = endpoint.index.clientById<QqWebsocketEndpoint>(endpoint.canonicalId);
    expect(client).toBe(endpoint.endpoint);
    const guilds = await client.guildService.getList();
    expect(guilds).toHaveLength(1);
    await endpoint.stop();
  });

  it('normalizes guild channels through endpoint management', async () => {
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => createMockBot(), { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await expect(endpoint.management.listChannels?.()).resolves.toEqual([
      {
        id: 'chan-1',
        name: 'general',
        parent: { type: 'guild', id: 'guild-1', name: 'Guild' },
      },
    ]);
    await endpoint.stop();
  });

  it('owns desired membership independently of live SDK retirement', async () => {
    const endpoint = await createAdapterHarness(defineQqAdapter, { appid: 'a', secret: 's', mode: 'websocket', id: 'ep-stop' }, { name: 'qq' });
    expect(endpoint.adapter.list()[0]).toMatchObject({ endpointId: 'ep-stop', desiredEnabled: true });
    expect(endpoint.endpoint).toBeInstanceOf(QqWebsocketEndpoint);
    await endpoint.stop();
    expect(endpoint.adapter.list()[0]).toMatchObject({ endpointId: 'ep-stop', started: false });
    expect(endpoint.adapter.getEndpoint(endpoint.adapter.list()[0]!.instanceId)).toBeUndefined();
  });
  it('keeps URL images in the text view and drops source-less images with a warn', () => {
    expect(formatOutboundText([{ type: 'image', data: { url: 'https://example.com/a.png' } }]))
      .toBe('https://example.com/a.png');
    expect(formatOutboundText([
      { type: 'text', data: { text: 'hi' } },
      { type: 'image', data: { file: 'base64-blob' } },
    ])).toBe('hi');
    expect(formatOutboundText([{ type: 'image', data: {} }])).toBe('');
  });

  it('sends http(s) image segments directly as URL media', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      },
      payload: [{ type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } }],
    });
    expect(mock.sent[0]).toEqual({
      kind: 'group',
      id: 'group-1',
      message: { type: 'image', data: { url: 'https://example.com/a.png' } },
    });
    await endpoint.stop();
  });

  it('uploads base64 / local image segments via the media file field', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'private',
        id: 'user-1',
      },
      payload: [
        { type: 'text', data: { text: '看图' } },
        { type: 'image', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } },
      ],
    });
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'private',
        id: 'user-1',
      },
      payload: [{ type: 'image', data: { media: { kind: 'path', value: '/tmp/a.png' } } }],
    });
    expect(mock.sent[0]?.message).toEqual([
      '看图',
      { type: 'image', data: { file: 'base64://aGk=' } },
    ]);
    expect(mock.sent[1]?.message).toEqual({
      type: 'image',
      data: { file: '/tmp/a.png' },
    });
    await endpoint.stop();
  });

  it('rejects an unrepresentable keyboard/media order before sending any earlier message', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'qq'), config: baseConfig,
    }), () => mock);
    try {
      await endpoint.start();
      await expect(endpoint.send({
        conversation: { endpoint: { id: endpoint.canonicalId, adapter: 'qq' }, kind: 'private', id: 'user-1' },
        payload: [
          { type: 'markdown', data: { content: 'before' } },
          { type: 'image', data: { media: { kind: 'base64', value: 'QUJD' } } },
          { type: 'keyboard', data: { id: 'controls' } },
        ],
      })).rejects.toMatchObject({ code: 'unsupported_operation', disposition: 'not_sent' });
      expect(mock.sent).toEqual([]);
    } finally { await endpoint.stop(); }
  });

  it('reports no delivery when the complete payload is dropped before the first native send', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'qq'), config: baseConfig,
    }), () => mock);
    try {
      await endpoint.start();
      await expect(endpoint.send({
        conversation: { endpoint: { id: endpoint.canonicalId, adapter: 'qq' }, kind: 'private', id: 'user-1' },
        payload: [{ type: 'markdown', data: { content: '' } }, { type: 'image', data: {} }],
      })).rejects.toMatchObject({ code: 'unsupported_operation', disposition: 'not_sent' });
      expect(mock.sent).toEqual([]);
    } finally { await endpoint.stop(); }
  });

  it('sends markdown segments as msg_type=2 payloads', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      },
      payload: [{ type: 'markdown', data: { content: '**粗体**' } }],
    });
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      },
      payload: [{
        type: 'markdown',
        data: { custom_template_id: 'tpl-1', params: [{ key: 'k', values: 'v' }] },
      }],
    });
    expect(mock.sent[0]?.message).toEqual({
      type: 'markdown',
      data: { content: '**粗体**' },
    });
    expect(mock.sent[1]?.message).toEqual({
      type: 'markdown',
      data: { custom_template_id: 'tpl-1', params: [{ key: 'k', values: 'v' }] },
    });
    await endpoint.stop();
  });

  it('expands keyboard rows into button segments with preceding text as markdown', async () => {
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      },
      payload: [
        { type: 'text', data: { text: '请操作' } },
        {
          type: 'keyboard',
          data: {
            rows: [
              [
                { id: 'b1', label: '确认', payload: 'ok', mode: 'command', command: { enter: true } },
                { id: 'b2', label: '取消', payload: 'cancel' },
              ],
            ],
          },
        },
      ],
    });
    expect(mock.sent[0]?.message).toEqual([
      { type: 'markdown', data: { content: '请操作' } },
      {
        type: 'button',
        data: {
          buttons: [
            expect.objectContaining({
              id: 'b1',
              action: expect.objectContaining({ type: 2, data: 'ok', enter: true }),
            }),
            expect.objectContaining({
              id: 'b2',
              action: expect.objectContaining({ type: 1, data: 'cancel' }),
            }),
          ],
        },
      },
    ]);
    await endpoint.stop();
  });

  it('passes template keyboards through as-is', () => {
    expect(formatOutbound([{ type: 'keyboard', data: { id: 'kbd-1' } }]))
      .toEqual({ type: 'keyboard', data: { id: 'kbd-1' } });
  });

  it('degrades unknown segments to text and drops unusable media with a warn', () => {
    expect(formatOutbound([
      { type: 'text', data: { text: 'a' } },
      { type: 'music', data: { text: 'b' } },
    ])).toBe('ab');
    expect(formatOutbound([{ type: 'image', data: {} }])).toBe('');
    expect(formatOutbound([{ type: 'markdown', data: {} }])).toBe('');
  });

  it('propagates SDK send failures to the caller', async () => {
    const mock = createMockBot();
    mock.sendGroupMessage = vi.fn(async () => {
      throw new Error('QQ API 500');
    });
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await expect(endpoint.send({ conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      }, payload: 'pong' }))
      .rejects.toMatchObject({ code: 'delivery_unconfirmed', disposition: 'unknown' });
    await endpoint.stop();
  });

  it('rejects when the send result carries no message id', async () => {
    const mock = createMockBot();
    mock.sendGroupMessage = vi.fn(async () => ({ code: 304023, message: 'audit rejected' }));
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => mock, { receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    await expect(endpoint.send({ conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'group-1',
      }, payload: 'pong' }))
      .rejects.toMatchObject({ code: 'platform_rejected', disposition: 'rejected', message: 'QQ platform rejected the outbound request (304023)' });
    await endpoint.stop();
  });

  it('creates a native middleware endpoint through the actual Adapter factory', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    const endpoint = await createAdapterHarness(defineQqAdapter, { id: 'qq', appid: 'a', secret: 's', mode: 'middleware' }, { name: 'qq', resources: new Map([[httpHostToken.id, http]]) });
    expect(endpoint.endpoint).toBeInstanceOf(QqHttpEndpoint);
    await endpoint.stop(); await http.close();
  });
  it('routes admitted messages through http endpoint when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const mock = createMockBot();
    const endpoint = await qqFixture(() => new QqHttpEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
http: createHttpHost({ host: '127.0.0.1', port: 0 }),
config: {
        context: 'qq',
        mode: 'middleware',
        id: 'test-qq-bot',
        appid: 'app-1',
        secret: 'secret-1',
        webhookPath: '/qq/webhook',
        sandbox: false,
      }}), () => ({
        ...mock,
        middleware: vi.fn(async () => undefined),
      }), gateway, undefined);
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.admit(textMessage());
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    await endpoint.stop();
  });

  it('drops QQ webhook inbound while closed and does not retry an unknown send', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const sent = vi.fn(async () => { throw new Error('QQ API 500'); });
    const mock = createMockBot();
    mock.sendGroupMessage = sent;
    const endpoint = await qqFixture(() => new QqHttpEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'qq-http'),
      http,
      config: {
        context: 'qq', mode: 'webhook', id: 'qq-http', appid: 'app-1', secret: 'secret-1',
        webhookPath: '/qq/hook', sandbox: false,
      },
    }), () => ({ ...mock, middleware: vi.fn(async () => undefined) }), { receive, send: vi.fn(async () => 'sent') });
    try {
      await endpoint.start();
      endpoint.endpoint.admit(textMessage());
      expect(receive).not.toHaveBeenCalled();
      endpoint.open();
      endpoint.endpoint.admit(textMessage());
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
      endpoint.close();
      endpoint.endpoint.admit(textMessage({ id: 'late' }));
      await new Promise((done) => setImmediate(done));
      expect(receive).toHaveBeenCalledTimes(1);
      await expect(endpoint.send({
        conversation: { endpoint: { id: 'qq-http', adapter: 'qq' }, kind: 'group', id: 'group-1' },
        payload: 'pong',
      })).rejects.toMatchObject({ code: 'delivery_unconfirmed', disposition: 'unknown' });
      expect(sent).toHaveBeenCalledTimes(1);
    } finally {
      await endpoint.stop();
      await http.close();
    }
  });
});

it('projects live QQ SDK transport status through disconnect and reconnect', async () => {
  const bot = createMockBot();
  const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => bot);
  expect(endpoint.transportState).toBe('idle'); await endpoint.start();
  expect(endpoint.transportState).toBe('open');
  Reflect.set(endpoint.endpoint.receiver, '_isReady', false); expect(endpoint.transportState).toBe('reconnecting');
  Reflect.set(endpoint.endpoint.receiver, '_isReady', true); expect(endpoint.transportState).toBe('open');
  await endpoint.stop(); expect(endpoint.transportState).toBe('stopped');
});

it('keeps successful QQ responses without a real message id unknown', () => {
  expect(() => resolveOutboundMessageId({ code: 0 })).toThrowError(expect.objectContaining({ code: 'delivery_unconfirmed', disposition: 'unknown' }));
  expect(() => resolveOutboundMessageId({ code: 40001, id: 'misleading', message: 'private response content' })).toThrowError(expect.objectContaining({ code: 'platform_rejected', disposition: 'rejected', message: 'QQ platform rejected the outbound request (40001)' }));
  expect(() => resolveOutboundMessageId({ code: 0, message_audit: { audit_id: 'pending' } })).toThrowError(expect.objectContaining({ code: 'delivery_unconfirmed', disposition: 'unknown' }));
});

it('bounds stalled QQ startup and cleans resources created by late readiness', async () => {
  vi.useFakeTimers();
  try {
    const bot = createMockBot(); let resolve!: () => void;
    vi.mocked(bot.start).mockImplementation(() => new Promise<void>(done => { resolve = done; }));
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => bot);
    const starting = endpoint.start();
    const rejected = expect(starting).rejects.toThrow('startup timed out');
    await vi.advanceTimersByTimeAsync(30_000); await rejected;
    expect(bot.stop).toHaveBeenCalledTimes(1);
    expect(endpoint.transportState).toBe('stopped');
    resolve(); await vi.advanceTimersByTimeAsync(0);
    expect(bot.stop).toHaveBeenCalledTimes(1);
    expect(endpoint.endpoint.receiver.isReady).toBe(false);
    await endpoint.stop(); expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('cancels QQ startup deadline immediately when endpoint stops', async () => {
  vi.useFakeTimers();
  try {
    const bot = createMockBot(); vi.mocked(bot.start).mockImplementation(() => new Promise<void>(() => {}));
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: baseConfig}), () => bot);
    const starting = expect(endpoint.start()).rejects.toMatchObject({ code: 'inactive' }); await vi.advanceTimersByTimeAsync(0);
    await endpoint.stop(); await starting;
    expect(vi.getTimerCount()).toBe(0);
    expect(endpoint.transportState).toBe('stopped');
  } finally { vi.useRealTimers(); }
});

describe('qq outage notification', () => {
  it('notifies the configured master through another adapter on transport close', async () => {
    const notifier = { configured: true, send: vi.fn(async () => true) };
    const bot = createMockBot();
    const endpoint = await qqFixture(() => new QqWebsocketEndpoint({id: capabilityId(rootPluginId(), adapterFeature, 'qq'),
config: resolveQqConfig({
        id: 'test-qq-bot',
        appid: 'app-1',
        secret: 'secret-1',
        notify: { adapter: 'icqq', endpoint: '10001', id: 'master-uin' },
      }) as typeof baseConfig,
notifier}), () => bot);
    await endpoint.start();
    endpoint.endpoint.receiver.emit('close');
    expect(notifier.send).toHaveBeenCalledWith(expect.stringContaining('QQ 机器人 test-qq-bot 掉线'));
    expect(notifier.send).toHaveBeenCalledWith(expect.stringContaining('平台操作'));
    await endpoint.stop();
  });
});

it('cancels a pending native QQ send without admitting a passive-source fallback on its late rejection', async () => {
  const mock = createMockBot();
  const endpoint = await qqFixture(() => new QqWebsocketEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'qq'), config: baseConfig }), () => mock);
  await endpoint.start(); const caller = new AbortController(); let fail!: (error: unknown) => void;
  vi.mocked(mock.sendGroupMessage).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const conversation = { endpoint: { adapter: 'qq', id: endpoint.canonicalId }, kind: 'group' as const, id: 'group-1' };
  const sending = endpoint.send({ conversation, signal: caller.signal, payload: 'synthetic reply' }).then(value => ({ value }), error => ({ error }));
  try {
    await vi.waitFor(() => expect(mock.sendGroupMessage).toHaveBeenCalledTimes(1)); caller.abort();
    let outcome: Awaited<typeof sending> | undefined; void sending.then(value => { outcome = value; });
    await vi.waitFor(() => expect(outcome).toMatchObject({ error: { disposition: 'unknown' } }), { timeout: 200 });
    fail(new Error('Request "/v2/groups/group-1/messages" failed with code(40034025): rejected'));
    await Promise.resolve(); await Promise.resolve(); expect(mock.sendGroupMessage).toHaveBeenCalledTimes(1);
    await expect(endpoint.send({ conversation, payload: 'fresh reply' })).resolves.toBe('group-group-1:sent-1');
  } finally { fail(new Error('synthetic cleanup')); await endpoint.stop(); await sending; }
});

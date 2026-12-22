import { wsConnectionFromMock } from '../../test-utils/http.js';
import { createAdapterHarness, createEndpointHarness, createTestEventGateway, createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { MilkyV1Client, ProtocolError } from '@imhelper/milky-v1';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import { httpHostToken } from '@zhin.js/http';
import { createHttpHost } from '@zhin.js/http/node';
import defineMilkyAdapter from '../adapters/milky/index.js';
import {
  MilkySseEndpoint,
  MilkyWebhookEndpoint,
  MilkyWssEndpoint,
  MilkyWsEndpoint,
  consumeSseBuffer,
  type MilkyWsSocket,
} from '../src/endpoint.js';
import {
  buildSendAction,
  extractInboundAudioUrl,
  formatInboundContent,
  formatInboundSegments,
  formatOutboundSegments,
  milkyInboundConversation,
  parseMessageReceiveData,
  resolveMilkyConfig,
  type MilkyEndpointConfig,
  type MilkyEvent,
  type MilkyIncomingMessage,
  type MilkyWsConfig,
} from '../src/protocol.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];

const milkyCapabilityId = capabilityId(rootPluginId(), adapterFeature, 'milky');
const milkyEndpointRef = {
  id: String(milkyCapabilityId),
  adapter: 'milky',
} as const;

function milkyConversation(kind: 'private' | 'group', id: string) {
  return {
    endpoint: milkyEndpointRef,
    kind,
    id,
  } as const;
}

const baseConfig: MilkyWsConfig = resolveMilkyConfig({
  connection: 'ws',
  id: 'test-milky',
  baseUrl: 'http://127.0.0.1:8080',
  access_token: 'secret',
  reconnect_interval: 50,
  heartbeat_interval: 60_000,
}) as MilkyWsConfig;

function createMockWs(): MilkyWsSocket & {
  emitOpen: () => void;
  emitPong: () => void;
  emitMessage: (data: string) => void;
  emitClose: (code?: number, reason?: string) => void;
  emitError: (error: Error) => void;
} {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const on = (event: string, listener: (...args: unknown[]) => void) => {
    const list = listeners.get(event) ?? [];
    list.push(listener);
    listeners.set(event, list);
  };
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) listener(...args);
  };
  return {
    readyState: 1,
    close: vi.fn(),
    ping: vi.fn(),
    on,
    emitOpen() {
      emit('open');
    },
    emitPong() {
      emit('pong');
    },
    emitMessage(data: string) {
      emit('message', data);
    },
    emitClose(code = 1000, reason = 'bye') {
      emit('close', code, reason);
    },
    emitError(error: Error) {
      emit('error', error);
    },
  };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await Promise.all(hosts.splice(0).map((host) => host.close().catch(() => undefined)));
});

describe('milky protocol helpers', () => {
  it('resolves ws config from plugin config', () => {
    const resolved = resolveMilkyConfig({
      connection: 'ws',
      id: 'bot',
      baseUrl: 'http://localhost:1',
    });
    expect(resolved).toMatchObject({
      connection: 'ws',
      id: 'bot',
      baseUrl: 'http://localhost:1',
      reconnect_interval: 5000,
      heartbeat_interval: 30_000,
    });
  });

  it('resolves webhook path from the expanded endpoint config', () => {
    const resolved = resolveMilkyConfig({
      connection: 'webhook',
      id: 'hook',
      baseUrl: 'http://127.0.0.1:8080',
      path: '/milky/webhook',
    });
    expect(resolved).toMatchObject({
      connection: 'webhook',
      id: 'hook',
      path: '/milky/webhook',
    });
  });

  it('does not infer endpoint config from process state or nested endpoint rows', () => {
    vi.stubEnv('MILKY_BOT_NAME', 'environment-bot');
    const nested = {
      endpoints: [{
        context: 'milky',
        id: 'nested-bot',
        baseUrl: 'http://127.0.0.1:8080',
      }],
    } as unknown as MilkyEndpointConfig;

    expect(() => resolveMilkyConfig(nested)).toThrow('non-empty id');
    expect(() => resolveMilkyConfig({
      id: '   ',
      baseUrl: 'http://127.0.0.1:8080',
    })).toThrow('non-empty id');
  });

  it('builds inbound ConversationRef and content from message_receive', () => {
    const event: MilkyEvent = {
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'group',
        peer_id: 100,
        message_seq: 9,
        sender_id: 42,
        time: 1,
        segments: [{ type: 'text', data: { text: 'hello' } }],
        group_member: { user_id: 42, card: 'Alice' },
      },
    };
    const data = parseMessageReceiveData(event)!;
    expect(milkyInboundConversation('root\0zhin.adapter\0milky', data)).toEqual({
      endpoint: { id: 'root\0zhin.adapter\0milky', adapter: 'root' },
      kind: 'group',
      id: '100',
    });
    expect(formatInboundContent(data)).toBe('hello');
  });

  it('maps temp scene to a private conversation inside its group container', () => {
    const data = parseMessageReceiveData({
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'temp',
        peer_id: 100,
        message_seq: 9,
        sender_id: 42,
        time: 1,
        segments: [{ type: 'text', data: { text: 'hi' } }],
        group: { group_id: 7 },
      },
    })!;
    expect(milkyInboundConversation('ep', data)).toEqual({
      endpoint: { id: 'ep', adapter: 'ep' },
      kind: 'private',
      id: '100',
      parent: { kind: 'group', id: '7' },
    });
  });

  function incomingMessage(segments: MilkyIncomingMessage['segments']): MilkyIncomingMessage {
    return {
      message_scene: 'group',
      peer_id: 100,
      message_seq: 9,
      sender_id: 42,
      time: 1,
      segments,
    };
  }

  it('maps media/mention/reply/face inbound segments to canonical Segment[]', () => {
    const segments = formatInboundSegments(incomingMessage([
      { type: 'reply', data: { message_seq: 7 } },
      { type: 'mention', data: { user_id: 10001, name: 'bot' } },
      { type: 'mention_all', data: {} },
      { type: 'text', data: { text: 'hi' } },
      { type: 'face', data: { face_id: '14' } },
      {
        type: 'image',
        data: { resource_id: 'img-r1', temp_url: 'https://cdn.example/a.jpg', summary: '[图片]' },
      },
      { type: 'record', data: { resource_id: 'rec-r1', temp_url: 'https://cdn.example/a.silk' } },
      { type: 'video', data: { resource_id: 'vid-r1', temp_url: 'https://cdn.example/a.mp4' } },
      { type: 'file', data: { file_id: 'fid-1', file_name: 'a.pdf', file_size: 1024 } },
    ]));
    expect(segments).toEqual([
      { type: 'reply', data: { message_id: 'group:100:7' } },
      { type: 'mention', data: { target: '10001', name: 'bot' } },
      { type: 'mention', data: { target: 'all' } },
      { type: 'text', data: { text: 'hi' } },
      { type: 'face', data: { id: '14' } },
      {
        type: 'image',
        data: { media: { kind: 'url', value: 'https://cdn.example/a.jpg' }, alt: '[图片]' },
      },
      { type: 'audio', data: { media: { kind: 'url', value: 'https://cdn.example/a.silk' } } },
      { type: 'video', data: { media: { kind: 'url', value: 'https://cdn.example/a.mp4' } } },
      {
        type: 'file',
        data: { media: { kind: 'file', value: 'fid-1' }, name: 'a.pdf', size: 1024 },
      },
    ]);
  });

  it('falls back to resource_id (kind=file) when media temp_url is absent', () => {
    const segments = formatInboundSegments(incomingMessage([
      { type: 'image', data: { resource_id: 'img-r2' } },
    ]));
    expect(segments).toEqual([
      { type: 'image', data: { media: { kind: 'file', value: 'img-r2' } } },
    ]);
  });

  it('keeps text-only messages unchanged and passes through unknown segment types', () => {
    const segments = formatInboundSegments(incomingMessage([
      { type: 'text', data: { text: 'hello' } },
      { type: 'light_app', data: { app_name: 'app', json_payload: '{}' } },
    ]));
    expect(segments).toEqual([
      { type: 'text', data: { text: 'hello' } },
      { type: 'light_app', data: { app_name: 'app', json_payload: '{}' } },
    ]);
    // 纯文本视图不受影响
    expect(formatInboundContent(incomingMessage([{ type: 'text', data: { text: 'hello' } }])))
      .toBe('hello');
  });

  it('builds send_*_message actions from the structured conversation', () => {
    expect(buildSendAction(milkyConversation('private', '1'), [{ type: 'text', data: { text: 'hi' } }])).toEqual({
      action: 'send_private_message',
      params: {
        user_id: 1,
        message: [{ type: 'text', data: { text: 'hi' } }],
      },
    });
    expect(buildSendAction(milkyConversation('group', '2'), [{ type: 'text', data: { text: 'hi' } }])).toEqual({
      action: 'send_group_message',
      params: {
        group_id: 2,
        message: [{ type: 'text', data: { text: 'hi' } }],
      },
    });
  });

  it('formats outbound string and segment payloads', () => {
    expect(formatOutboundSegments('pong')).toEqual([{ type: 'text', data: { text: 'pong' } }]);
    expect(formatOutboundSegments([
      { type: 'text', data: { text: 'see' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://x/a.png' } } },
    ])).toEqual([
      { type: 'text', data: { text: 'see' } },
      { type: 'image', data: { uri: 'https://x/a.png' } },
    ]);
  });

  it('sends base64 media segments directly as base64:// uri', () => {
    expect(formatOutboundSegments([
      { type: 'image', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } },
    ])).toEqual([
      { type: 'image', data: { uri: 'base64://aGk=' } },
    ]);
    // 已带 base64:// 前缀的值原样透传
    expect(formatOutboundSegments([
      { type: 'image', data: { media: { kind: 'base64', value: 'base64://aGk=' } } },
    ])).toEqual([
      { type: 'image', data: { uri: 'base64://aGk=' } },
    ]);
  });

  it('maps canonical audio/video media segments to milky wire segments', () => {
    expect(formatOutboundSegments([
      { type: 'audio', data: { media: { kind: 'url', value: 'https://x/a.silk' } } },
      {
        type: 'video',
        data: {
          media: { kind: 'url', value: 'https://x/a.mp4' },
          thumb_uri: 'https://x/a.jpg',
        },
      },
    ])).toEqual([
      { type: 'record', data: { uri: 'https://x/a.silk' } },
      { type: 'video', data: { uri: 'https://x/a.mp4', thumb_uri: 'https://x/a.jpg' } },
    ]);
  });

  it('drops undeliverable media segments with a warn', () => {
    // 无 canonical media 引用：丢弃
    expect(formatOutboundSegments([
      { type: 'text', data: { text: 'hi' } },
      { type: 'image', data: {} },
    ])).toEqual([{ type: 'text', data: { text: 'hi' } }]);
    // kind=path / file：Milky 资源 uri 不支持，丢弃
    expect(formatOutboundSegments([
      { type: 'image', data: { media: { kind: 'path', value: '/tmp/a.png' } } },
      { type: 'video', data: { media: { kind: 'file', value: 'res-1' } } },
      { type: 'text', data: { text: 'end' } },
    ])).toEqual([{ type: 'text', data: { text: 'end' } }]);
    // file 段：Milky 消息 API 无对应 wire 段，丢弃
    expect(formatOutboundSegments([
      { type: 'file', data: { media: { kind: 'file', value: 'fid-1' }, name: 'a.pdf' } },
    ])).toEqual([{ type: 'text', data: { text: '' } }]);
  });
});

describe('milky plugin runtime adapter', () => {
  it('exposes a structured ProtocolError with the complete failed response', async () => {
    const response = {
      status: 'failed' as const,
      retcode: 1001,
      message: 'not logged in',
      data: { retryable: true },
    };
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => response),
      createWebSocket: () => { const socket = createMockWs(); queueMicrotask(() => socket.emitOpen()); return socket; },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });

    const error = await endpoint.endpoint.call('get_login_info').catch((cause) => cause);
    expect(error).toMatchObject({
      name: 'ProtocolError',
      protocol: 'milky-v1',
      operation: 'get_login_info',
      kind: 'protocol',
      code: 1001,
      response,
    });
    expect(error).toBeInstanceOf(ProtocolError);
  });

  it('exposes the published Client and routes ingest through its public event stream', async () => {
    const events = vi.fn(async () => undefined);
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => { const socket = createMockWs(); queueMicrotask(() => socket.emitOpen()); return socket; },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEndpointEventGateway({ receive: events }) });
    const rawEvent = {
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'friend' as const,
        peer_id: 42,
        message_seq: 7,
        sender_id: 42,
        time: 1,
        segments: [{ type: 'text', data: { text: 'hello' } }],
      },
    };
    const raw = vi.fn();
    const message = vi.fn();

    expect(endpoint.endpoint).toBeInstanceOf(MilkyV1Client);
    endpoint.endpoint.on('event', raw);
    endpoint.endpoint.on('message.private', message);
    await endpoint.start(); endpoint.open();
    endpoint.endpoint.ingest(rawEvent);

    expect(raw).toHaveBeenCalledWith(rawEvent);
    expect(message).toHaveBeenCalledWith(expect.objectContaining({
      message_id: 'milky:friend:42:7',
      user_id: '42',
    }));
    await vi.waitFor(() => expect(events).toHaveBeenCalledWith(expect.objectContaining({
      name: 'platform.receive',
      payload: expect.objectContaining({ name: 'message.private' }),
      client: endpoint.endpoint,
    })));
    await vi.waitFor(() => expect(events).toHaveBeenCalledWith(expect.objectContaining({
      name: 'platform.receive',
      payload: { name: 'event', event: rawEvent },
      client: endpoint.endpoint,
    })));
  });

  it('projects non-message requests through the Client public event map', async () => {
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => { const socket = createMockWs(); queueMicrotask(() => socket.emitOpen()); return socket; },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEndpointEventGateway({ receive: vi.fn() }) });
    const request = vi.fn();
    endpoint.endpoint.on('request.group', request);

    endpoint.endpoint.ingest({
      event_type: 'group_join_request',
      time: 1,
      self_id: 1,
      data: {
        notification_seq: 7,
        group_id: 200,
        initiator_id: 42,
        is_filtered: false,
        comment: 'please',
      },
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      group_id: '200',
      user_id: '42',
      request_type: 'group',
    }));
  });

  it('routes admitted message events through OutboundMessageService when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const ws = createMockWs();
    const callApi = vi.fn(async () => ({}));
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi,
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });

    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      event_type: 'message_receive',
      time: 1_700_000_000,
      self_id: 1,
      data: {
        message_scene: 'friend',
        peer_id: 10001,
        message_seq: 42,
        sender_id: 10001,
        time: 1_700_000_000,
        segments: [{ type: 'text', data: { text: '你好' } }],
        friend: { user_id: 10001, nickname: 'Alice' },
      },
    });

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: milkyConversation('private', '10001'),
      message: {
        conversation: milkyConversation('private', '10001'),
        id: 'friend:10001:42',
      },
      content: '你好',
      sender: expect.objectContaining({ id: '10001' }),
      metadata: expect.objectContaining({ nickname: 'Alice' }),
    }));

    await endpoint.stop();
    expect(ws.close).toHaveBeenCalled();
  });

  it('drops a half-open connection that stops answering pings and reconnects', async () => {
    vi.useFakeTimers();
    const sockets: Array<ReturnType<typeof createMockWs> & { terminate: ReturnType<typeof vi.fn> }> = [];
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: { ...baseConfig, heartbeat_interval: 1_000, reconnect_interval: 500 },
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        const ws = createMockWs();
        const socket = Object.assign(ws, {
          // Only terminate() ends a half-open socket; its close event follows.
          terminate: vi.fn(() => ws.emitClose(1006, '')),
        });
        sockets.push(socket);
        queueMicrotask(() => ws.emitOpen());
        return socket;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(async () => undefined), send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    // Answered pings keep the connection however long it stays quiet.
    for (let i = 0; i < 6; i += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      sockets[0].emitPong();
    }
    expect(sockets[0].terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sockets[0].terminate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2);
    expect(endpoint.index.describe()[0]?.transportState).toBe('open');
    await endpoint.stop();
  });

  it('does not admit inbound while closed', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.endpoint.ingest({
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'friend',
        peer_id: 1,
        message_seq: 1,
        sender_id: 1,
        time: 1,
        segments: [{ type: 'text', data: { text: 'nope' } }],
      },
    });
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('sends outbound payloads via HTTP send_private_message', async () => {
    const ws = createMockWs();
    const callApi = vi.fn(async () => ({
      status: 'ok' as const,
      retcode: 0,
      data: { message_seq: 99 },
    }));
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi,
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });
    await endpoint.start();
    endpoint.open();

    await expect(endpoint.send({
      conversation: milkyConversation('private', '10001'),
      payload: 'pong',
    })).resolves.toBe('friend:10001:99');

    expect(callApi).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'http://127.0.0.1:8080', action: 'send_private_message', params: {
        user_id: 10001,
        message: [{ type: 'text', data: { text: 'pong' } }],
      } }),
    );
    await endpoint.stop();
  });

  it('admits inbound events received over the socket when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    ws.emitMessage(JSON.stringify({
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'group',
        peer_id: 200,
        message_seq: 7,
        sender_id: 9,
        time: 1,
        segments: [{ type: 'text', data: { text: 'from-ws' } }],
      },
    }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: milkyConversation('group', '200'),
      content: 'from-ws',
    }));
    await endpoint.stop();
  });

  it('marks mentioned when a mention segment targets the bot self_id', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      event_type: 'message_receive',
      time: 1,
      self_id: 10001,
      data: {
        message_scene: 'group',
        peer_id: 200,
        message_seq: 8,
        sender_id: 9,
        time: 1,
        segments: [
          { type: 'mention', data: { user_id: 10001 } },
          { type: 'text', data: { text: ' 在吗' } },
        ],
        group_member: { user_id: 9, nickname: 'bob', role: 'admin' },
      },
    });
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: milkyConversation('group', '200'),
      sender: expect.objectContaining({ id: '9', platform: { standing: 'admin' } }),
      mentioned: true, metadata: expect.objectContaining({ nickname: 'bob' }),
    }));
    await endpoint.stop();
  });

  it('does not mark mentioned when a mention targets someone else', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      event_type: 'message_receive',
      time: 1,
      self_id: 10001,
      data: {
        message_scene: 'group',
        peer_id: 200,
        message_seq: 9,
        sender_id: 9,
        time: 1,
        segments: [
          { type: 'mention', data: { user_id: 10002 } },
          { type: 'text', data: { text: ' 在吗' } },
        ],
      },
    });
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    const metadata = receive.mock.calls[0]?.[0]?.metadata as Record<string, unknown>;
    expect(receive.mock.calls[receive.mock.calls.length - 1]?.[0]?.mentioned).toBeFalsy();
    await endpoint.stop();
  });

  it('creates webhook endpoint when httpHostToken provided', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createAdapterHarness(defineMilkyAdapter, {
        connection: 'webhook',
        id: 'hook',
        baseUrl: 'http://127.0.0.1:8080',
        path: '/milky/webhook',
      }, { name: 'milky', resources: new Map([[httpHostToken.id, http]]) });
    expect(endpoint.endpoint).toBeInstanceOf(MilkyWebhookEndpoint);
  });

  it('creates reverse-wss endpoint when httpHostToken provided', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createAdapterHarness(defineMilkyAdapter, {
        connection: 'wss',
        id: 'rev',
        baseUrl: 'http://127.0.0.1:8080',
        path: '/milky/ws',
      }, { name: 'milky', resources: new Map([[httpHostToken.id, http]]) });
    expect(endpoint.endpoint).toBeInstanceOf(MilkyWssEndpoint);
  });

  it('creates sse endpoint and admits events from stream frames', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    let onMessage!: (data: string) => void;
    let onOpen!: () => void;
    const endpoint = await createEndpointHarness(() => new MilkySseEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: resolveMilkyConfig({
        connection: 'sse',
        id: 'sse-bot',
        baseUrl: 'http://127.0.0.1:8080',
      }) as never,
      createSseStream: (options) => {
        onMessage = options.onMessage;
        onOpen = options.onOpen ?? (() => undefined);
        queueMicrotask(() => onOpen());
        return {
          closed: new Promise(() => undefined),
          close() { /* noop */ },
        };
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    onMessage(JSON.stringify({
      event_type: 'message_receive',
      time: 1,
      self_id: 1,
      data: {
        message_scene: 'friend',
        peer_id: 100,
        message_seq: 7,
        sender_id: 100,
        time: 1,
        segments: [
          { type: 'text', data: { text: 'hi' } },
          { type: 'record', data: { uri: 'https://cdn.example/a.silk' } },
        ],
        friend: { user_id: 100, nickname: 'Bob' },
      },
    }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]?.[0]).toMatchObject({
      content: 'hi[audio:https://cdn.example/a.silk]',
      segments: expect.arrayContaining([
        expect.objectContaining({ type: 'text', data: { text: 'hi' } }),
        expect.objectContaining({ type: 'audio', data: { media: { kind: 'url', value: 'https://cdn.example/a.silk' } } }),
      ]),
    });
    await endpoint.stop();

    const created = await createAdapterHarness(defineMilkyAdapter, {
        connection: 'sse',
        id: 'sse-bot',
        baseUrl: 'http://127.0.0.1:8080',
      }, { name: 'milky' });
    expect(created.endpoint).toBeInstanceOf(MilkySseEndpoint);
  });

  it('parses SSE data frames', () => {
    const messages: string[] = [];
    const rest = consumeSseBuffer('data: {"a":1}\n\ndata: hi\n\npartial', (data) => {
      messages.push(data);
    });
    expect(messages).toEqual(['{"a":1}', 'hi']);
    expect(rest).toBe('partial');
  });

  it('extracts inbound audio url from record segments', () => {
    expect(extractInboundAudioUrl({
      message_scene: 'friend',
      peer_id: 1,
      message_seq: 1,
      sender_id: 1,
      time: 1,
      segments: [{ type: 'record', data: { url: 'https://x/a.wav' } }],
    })).toBe('https://x/a.wav');
  });

  it('handles webhook POST and routes events through OutboundMessageService', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const endpoint = await createEndpointHarness(() => new MilkyWebhookEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      http,
      config: resolveMilkyConfig({
        connection: 'webhook',
        id: 'hook',
        baseUrl: 'http://127.0.0.1:8080',
        path: '/milky/webhook',
      }) as ReturnType<typeof resolveMilkyConfig> & { connection: 'webhook' },
      callApi: vi.fn(async () => ({})),
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });

    await endpoint.start();
    const { port } = await http.listen();
    endpoint.open();

    const res = await globalThis.fetch(`http://127.0.0.1:${port}/milky/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: 'message_receive',
        time: 1,
        self_id: 1,
        data: {
          message_scene: 'friend',
          peer_id: 10001,
          message_seq: 42,
          sender_id: 10001,
          time: 1,
          segments: [{ type: 'text', data: { text: 'from-webhook' } }],
          friend: { user_id: 10001, nickname: 'Alice' },
        },
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: 'ok' });
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: milkyConversation('private', '10001'),
      message: {
        conversation: milkyConversation('private', '10001'),
        id: 'friend:10001:42',
      },
      content: 'from-webhook',
      sender: expect.objectContaining({ id: '10001' }),
      metadata: expect.objectContaining({ nickname: 'Alice' }),
    }));

    await endpoint.stop();
  });
});

describe('milky ws lifecycle', () => {
  function pingCalls(ws: ReturnType<typeof createMockWs>): number {
    return (ws.ping as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
  }

  it('resets state and does not reconnect when the initial connect closes before open', async () => {
    let attempt = 0;
    const createGeneration = async () => await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig, // reconnect_interval: 50
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        attempt += 1;
        const ws = createMockWs();
        queueMicrotask(() => {
          if (attempt === 1) ws.emitClose(1006, 'refused');
          else ws.emitOpen();
        });
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    const endpoint = await createGeneration();

    await expect(endpoint.start()).rejects.toThrow('Milky WS 关闭');
    // 等超过一个 reconnect_interval，不应武装重连
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(attempt).toBe(1);
    // A failed initial Index is retired; a fresh generation owns the next attempt.
    await expect(endpoint.start()).rejects.toMatchObject({ code: 'closed' });
    const retry = await createGeneration();
    await retry.start();
    expect(attempt).toBe(2);
    await retry.stop();
  });

  it('reconnects only after an established connection closes', async () => {
    const sockets: ReturnType<typeof createMockWs>[] = [];
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        const ws = createMockWs();
        sockets.push(ws);
        queueMicrotask(() => {
          if (sockets.length === 1) ws.emitOpen();
        });
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });

    await endpoint.start();
    sockets[0]!.emitClose(1006, 'lost');
    await vi.waitFor(() => expect(sockets.length).toBe(2));
    await endpoint.stop();
  });

  it('clears the heartbeat interval when the socket closes', async () => {
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: resolveMilkyConfig({
        connection: 'ws',
        id: 'hb-milky',
        baseUrl: 'http://127.0.0.1:8080',
        access_token: 'secret',
        reconnect_interval: 10_000,
        heartbeat_interval: 20,
      }) as MilkyWsConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => {
        queueMicrotask(() => ws.emitOpen());
        return ws;
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });

    await endpoint.start();
    await new Promise((resolve) => setTimeout(resolve, 70));
    const pingsBeforeClose = pingCalls(ws);
    expect(pingsBeforeClose).toBeGreaterThan(0);

    ws.emitClose(1006, 'lost');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pingCalls(ws)).toBe(pingsBeforeClose);

    await endpoint.stop();
  });
});

describe('milky reverse ws lifecycle', () => {
  it('leaves keepalive to the Host and closes the accepted connection on stop', async () => {
    let acceptConnection: ((connection: unknown) => void) | undefined;
    const releaseRoute = vi.fn();
    const http = {
      ws: vi.fn(() => ({
        onConnection(listener: (connection: unknown) => void) {
          acceptConnection = listener;
          return releaseRoute;
        },
        close: vi.fn(),
      })),
    };
    const ws = createMockWs();
    const endpoint = await createEndpointHarness(() => new MilkyWssEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      http: http as never,
      config: resolveMilkyConfig({
        connection: 'wss',
        id: 'reverse-bot',
        baseUrl: 'http://127.0.0.1:8080',
        path: '/milky/ws',
        heartbeat_interval: 20,
      }) as never,
      callApi: vi.fn(async () => ({})),
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });

    await endpoint.start();
    endpoint.open();
    acceptConnection?.(wsConnectionFromMock({
      socket: ws,
      request: { headers: {}, url: '/', socket: { remoteAddress: '127.0.0.1' } },
    }));
    // Keepalive pings belong to the Host transport; the endpoint never pings itself.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(ws.ping).not.toHaveBeenCalled();

    await endpoint.stop();
    expect(ws.close).toHaveBeenCalled();
    expect(releaseRoute).toHaveBeenCalledOnce();
  });

  it('ignores a replaced socket close without releasing the current client binding', async () => {
    let acceptConnection: ((connection: unknown) => void) | undefined;
    const http = {
      ws: vi.fn(() => ({
        onConnection(listener: (connection: unknown) => void) {
          acceptConnection = listener;
          return vi.fn();
        },
        close: vi.fn(),
      })),
    };
    const endpoint = await createEndpointHarness(() => new MilkyWssEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      http: http as never,
      config: resolveMilkyConfig({
        connection: 'wss',
        id: 'replacement-bot',
        baseUrl: 'http://127.0.0.1:8080',
        path: '/milky/ws',
      }) as never,
      callApi: vi.fn(async () => ({})),
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    const releaseFirst = vi.fn();
    const releaseSecond = vi.fn();
    const acceptClientSocket = vi.spyOn(endpoint.endpoint, 'acceptWebSocket')
      .mockReturnValueOnce(releaseFirst)
      .mockReturnValueOnce(releaseSecond);
    const first = createMockWs();
    const second = createMockWs();
    const connection = (socket: MilkyWsSocket) => (wsConnectionFromMock({
      socket,
      request: { headers: {}, url: '/', socket: { remoteAddress: '127.0.0.1' } },
    }));

    await endpoint.start();
    acceptConnection?.(connection(first));
    await vi.waitFor(() => expect(acceptClientSocket).toHaveBeenCalledTimes(1));
    acceptConnection?.(connection(second));
    await vi.waitFor(() => expect(acceptClientSocket).toHaveBeenCalledTimes(2));
    expect(releaseFirst).toHaveBeenCalledOnce();

    first.emitClose(1000, 'late close');
    expect(releaseSecond).not.toHaveBeenCalled();

    await endpoint.stop();
    expect(releaseSecond).toHaveBeenCalledOnce();
  });
});

describe('milky sse lifecycle', () => {
  it('resets state and does not reconnect when the initial connect fails before open', async () => {
    let attempt = 0;
    const createGeneration = async () => await createEndpointHarness(() => new MilkySseEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: resolveMilkyConfig({
        connection: 'sse',
        id: 'sse-retry-bot',
        baseUrl: 'http://127.0.0.1:8080',
        reconnect_interval: 50,
      }) as never,
      createSseStream: (options) => {
        attempt += 1;
        if (attempt === 1) queueMicrotask(() => options.onError?.(new Error('boom')));
        else queueMicrotask(() => options.onOpen?.());
        return {
          closed: new Promise(() => undefined),
          close() { /* noop */ },
        };
      },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    const endpoint = await createGeneration();

    await expect(endpoint.start()).rejects.toThrow('boom');
    // 等超过一个 reconnect_interval，不应武装重连
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(attempt).toBe(1);
    // A failed initial Index is retired; a fresh generation owns the next attempt.
    await expect(endpoint.start()).rejects.toMatchObject({ code: 'closed' });
    const retry = await createGeneration();
    await retry.start();
    expect(attempt).toBe(2);
    await retry.stop();
  });

  it('resolves start when the stream is stopped during connect (主动停止不算失败)', async () => {
    let resolveClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const endpoint = await createEndpointHarness(() => new MilkySseEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: resolveMilkyConfig({
        connection: 'sse',
        id: 'sse-stop-bot',
        baseUrl: 'http://127.0.0.1:8080',
      }) as never,
      createSseStream: () => ({
        closed,
        close() {
          queueMicrotask(() => resolveClosed());
        },
      }),
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });

    // 基座语义：stop-during-connect 静默 settle（主动停止），start 不再 reject
    const startPromise = endpoint.start();
    await endpoint.stop();
    await expect(startPromise).resolves.toBeUndefined();
  });
});

describe('milky inbound media origins (#1250 第 48 批)', () => {
  it('declares the configured Milky server', async () => {
    const h = await createEndpointHarness(() => new MilkyWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'milky'),
      config: baseConfig,
      callApi: vi.fn(async () => ({})),
      createWebSocket: () => { const socket = createMockWs(); queueMicrotask(() => socket.emitOpen()); return socket; },
    }), { name: 'milky', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    try {
      await h.start();
      expect(h.index.inboundMediaOrigins(h.canonicalId)).toEqual(['http://127.0.0.1:8080']);
    } finally { await h.stop(); }
  });
});

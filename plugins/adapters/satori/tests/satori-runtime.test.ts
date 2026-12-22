import { createAdapterHarness, createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { SatoriV1Client } from '@imhelper/satori-v1';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { listEndpointManagementCapabilities } from 'zhin.js/adapter';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import { httpHostToken } from '@zhin.js/http';
import { createHttpHost } from '@zhin.js/http/node';
import defineSatoriAdapter from '../adapters/satori/index.js';
import {
  SatoriWebhookEndpoint,
  SatoriWsEndpoint,
  type CreateSatoriWebSocket,
  type SatoriWsSocket,
} from '../src/endpoint.js';
import {
  SatoriOpcode,
  buildWsUrl,
  formatInboundContent,
  formatSatoriOutbound,
  isMessageEvent,
  resolveSatoriConfig,
  type SatoriEventBody,
  type SatoriApiRequest,
} from '../src/protocol.js';
import { verifySatoriToken } from '../src/webhook.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];

const baseConfig = resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
  id: 'test-satori',
  connection: 'ws',
  baseUrl: 'http://127.0.0.1:5140',
  token: 'secret',
  heartbeat_interval: 60_000,
});

function createMockSocket(): SatoriWsSocket & {
  emit(event: 'open' | 'message' | 'close' | 'error', ...args: unknown[]): void;
  sent: string[];
} {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const sent: string[] = [];
  return {
    readyState: 1,
    sent,
    send(data: string) {
      sent.push(data);
    },
    close() {
      /* noop */
    },
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    emit(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
  };
}

function createWsFactory(socket: ReturnType<typeof createMockSocket>): CreateSatoriWebSocket {
  return () => {
    queueMicrotask(() => socket.emit('open'));
    return socket;
  };
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(hosts.splice(0).map((host) => host.close().catch(() => undefined)));
});

describe('satori protocol helpers', () => {
  it('resolves ws config from plugin config', () => {
    const resolved = resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
      id: 'bot',
      baseUrl: 'http://sdk.local',
      token: 't',
    });
    expect(resolved).toMatchObject({
      context: 'satori',
      connection: 'ws',
      id: 'bot',
      baseUrl: 'http://sdk.local',
      token: 't',
      heartbeat_interval: 10_000,
    });
  });

  it('resolves webhook config from plugin config', () => {
    const resolved = resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
      id: 'hook',
      connection: 'webhook',
      baseUrl: 'http://sdk.local',
      path: '/satori/webhook',
      token: 't',
    });
    expect(resolved).toMatchObject({
      connection: 'webhook',
      baseUrl: 'http://sdk.local',
      path: '/satori/webhook',
      token: 't',
    });
  });

  it('builds ws url with access_token', () => {
    expect(buildWsUrl('http://127.0.0.1:5140/', 'tok')).toContain('access_token=tok');
  });

  it('detects message events', () => {
    expect(isMessageEvent({
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: 'm1', content: 'hi' },
    })).toBe(true);
    expect(isMessageEvent({ type: 'guild-added' })).toBe(false);
  });

  it('formats inbound content', () => {
    expect(formatInboundContent({
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: '1', content: 'hello' },
    })).toBe('hello');
  });

  it('formats outbound string and segments', () => {
    expect(formatSatoriOutbound('pong')).toBe('pong');
    expect(formatSatoriOutbound([
      { type: 'text', data: { text: 'hi ' } },
      { type: 'mention', data: { name: 'Bot' } },
    ])).toBe('hi <at name="Bot"/>');
  });

  it('formats outbound media segments from canonical data.media', () => {
    expect(formatSatoriOutbound([
      { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } },
    ])).toBe('<img src="https://example.com/a.png"/>');
    expect(formatSatoriOutbound([
      { type: 'audio', data: { media: { kind: 'url', value: 'https://example.com/a.mp3' } } },
      { type: 'file', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'text/plain' } } },
    ])).toBe('<audio src="https://example.com/a.mp3"/><file src="base64://aGk="/>');
    // 已带 base64:// 前缀的值不重复加前缀
    expect(formatSatoriOutbound([
      { type: 'video', data: { media: { kind: 'base64', value: 'base64://aGk=' } } },
    ])).toBe('<video src="base64://aGk="/>');
  });

  it('drops outbound media segments without a deliverable canonical media ref', () => {
    expect(formatSatoriOutbound([
      { type: 'text', data: { text: 'a' } },
      { type: 'image', data: {} },
      { type: 'video', data: { media: { kind: 'path', value: '/tmp/a.mp4' } } },
      { type: 'file', data: { media: { kind: 'file', value: 'opaque-id' } } },
    ])).toBe('a');
  });
});

describe('satori plugin runtime adapter', () => {
  it('projects non-message requests through the Client public event map', async () => {
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    const request = vi.fn();
    endpoint.endpoint.on('request.group', request);

    endpoint.endpoint.ingest({
      id: 'request-7',
      type: 'guild-request',
      platform: 'test',
      self_id: 'bot-1',
      timestamp: 1_000,
      guild: { id: 'guild-1' },
      user: { id: 'user-1' },
      message: { id: 'message-1', content: 'please' },
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      request_id: 'request-7',
      group_id: 'guild-1',
      user_id: 'user-1',
      request_type: 'group',
    }));
  });

  it('routes admitted events through OutboundMessageService when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });

    await endpoint.start();
    endpoint.open();
    expect(endpoint.endpoint).toBeInstanceOf(SatoriV1Client);

    const body: SatoriEventBody = {
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: 'msg-1', content: '你好' },
      channel: { id: 'ch-1', type: 0 },
      user: { id: 'u-1', name: 'alice' },
    };
    endpoint.endpoint.ingest(body);

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'ch-1' }),
      message: expect.objectContaining({ id: 'msg-1' }),
      content: '你好',
      sender: expect.objectContaining({ id: 'u-1', name: 'alice' }),
    }));

    await endpoint.stop();
  });

  it('does not admit inbound while closed', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.endpoint.ingest({
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: '1', content: 'nope' },
      channel: { id: 'ch' },
      user: { id: 'u' },
    });
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('marks mentioned when an at element targets the login selfId', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({ type: 'login-updated', login: { platform: 'test', user: { id: 'bot-1' } } });

    endpoint.endpoint.ingest({
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: 'm-at', content: '<at id="bot-1"/> 在吗' },
      channel: { id: 'ch-1', type: 0 },
      user: { id: 'u-1', name: 'alice' },
    });

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'ch-1' }),
      content: '<at id="bot-1"/> 在吗',
      mentioned: true,
      segments: [
        { type: 'mention', data: { target: 'bot-1' } },
        { type: 'text', data: { text: ' 在吗' } },
      ],
    }));
    await endpoint.stop();
  });

  it('does not mark mentioned when the at element targets someone else', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({ type: 'login-updated', login: { platform: 'test', user: { id: 'bot-1' } } });

    endpoint.endpoint.ingest({
      type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
      message: { id: 'm-other', content: '<at id="user-2"/> 在吗' },
      channel: { id: 'ch-1', type: 0 },
      user: { id: 'u-1', name: 'alice' },
    });

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    const metadata = receive.mock.calls[0]?.[0]?.metadata as Record<string, unknown>;
    expect(receive.mock.calls[receive.mock.calls.length - 1]?.[0]?.mentioned).toBeFalsy();
    await endpoint.stop();
  });

  it('sends IDENTIFY on ws open', async () => {
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });
    await endpoint.start();
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    const identify = JSON.parse(socket.sent[0]!) as { op: number; body: { token?: string } };
    expect(identify.op).toBe(SatoriOpcode.IDENTIFY);
    expect(identify.body.token).toBe('secret');
    await endpoint.stop();
  });

  it('admits EVENT signals from the websocket', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    socket.emit('message', JSON.stringify({
      op: SatoriOpcode.EVENT,
      body: {
        type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
        sn: 3,
        message: { id: 'm2', content: 'from-ws' },
        channel: { id: 'channel-a', type: 1 },
        user: { id: 'user-a' },
      },
    }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'private', id: 'channel-a' }),
      content: 'from-ws',
      metadata: expect.objectContaining({ channelType: 'private' }),
    }));
    await endpoint.stop();
  });

  it('returns the triggering referrer unchanged on a passive reply', async () => {
    const referrer = {
      type: 'im.message.receive_v1',
      event: { message: { message_id: 'xxxxxxxx', thread_id: 'thread-1' } },
    };
    const callApi = vi.fn(async () => [{ id: 'out-1' }]);
    const reply: { current?: () => Promise<string> } = {};
    const receive = vi.fn(async () => {
      await reply.current?.();
      return Object.freeze({ matched: true, value: 'ok' });
    });
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
      callApi,
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    reply.current = () => endpoint.send({
      conversation: { endpoint: { id: 'test-endpoint', adapter: 'test' }, kind: 'group', id: 'ch-1' },
      payload: 'reply',
    });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      type: 'message-created',
      login: { platform: 'test', user: { id: 'bot-1' } },
      referrer,
      message: { id: 'msg-1', content: 'hi' },
      channel: { id: 'ch-1', type: 0 },
      user: { id: 'u-1' },
    });
    await vi.waitFor(() => expect(callApi).toHaveBeenCalled());
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'message',
      method: 'create',
      params: { channel_id: 'ch-1', content: 'reply', referrer },
    }));
    await endpoint.send({
      conversation: { endpoint: { id: 'test-endpoint', adapter: 'test' }, kind: 'group', id: 'ch-1' },
      payload: 'later',
    });
    expect(callApi).toHaveBeenLastCalledWith(expect.objectContaining({
      params: { channel_id: 'ch-1', content: 'later' },
    }));
    await endpoint.stop();
  });

  it('admits guild emoji events as notices', async () => {
    const receiveNotice = vi.fn(async () => undefined);
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
    }), {
      name: 'satori',
      capabilities: ['inbound', 'outbound'],
      operations: ['recall', 'reaction'],
      gateway: createTestEventGateway(
        { receive: vi.fn(async () => Object.freeze({ matched: false })) },
        { receiveNotice },
      ),
    });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      type: 'guild-emoji-added',
      sn: 8,
      timestamp: 1_700_000_000_000,
      login: { platform: 'test', user: { id: 'bot-1' } },
      guild: { id: 'guild-1' },
      emoji: { id: 'emoji-1', name: 'smile' },
    });
    await vi.waitFor(() => expect(receiveNotice).toHaveBeenCalled());
    expect(receiveNotice).toHaveBeenCalledWith(expect.objectContaining({
      type: 'notice',
      name: 'notice.group.emoji_added',
      value: 'smile',
    }));
    await endpoint.stop();
  });


  it('admits friend-request into the request pipeline and approves with message_id', async () => {
    const callApi = vi.fn(async () => undefined);
    const receiveRequest = vi.fn(async () => undefined);
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
      callApi,
    }), {
      name: 'satori',
      capabilities: ['inbound', 'outbound'],
      operations: ['recall', 'reaction'],
      gateway: createTestEventGateway(
        { receive: vi.fn(async () => Object.freeze({ matched: false })) },
        { receiveRequest },
      ),
    });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({
      type: 'friend-request',
      timestamp: 1_700_000_000_000,
      login: { platform: 'test', user: { id: 'bot-1' } },
      user: { id: 'user-9', name: 'neo' },
      friend: { user: { id: 'user-9', name: 'neo' }, nick: 'N' },
      message: { id: 'req-9', content: 'add me' },
    });
    await vi.waitFor(() => expect(receiveRequest).toHaveBeenCalled());
    const request = receiveRequest.mock.calls[0]?.[0] as {
      name: string;
      actor: { id: string; name?: string };
      comment?: string;
      $approve: (remark?: string) => Promise<void>;
      $reject: (reason?: string) => Promise<void>;
    };
    expect(request).toMatchObject({
      type: 'request',
      name: 'request.friend.add',
      actor: { id: 'user-9', name: 'neo' },
      comment: 'add me',
      conversation: expect.objectContaining({ kind: 'private', id: 'user-9' }),
    });
    await request.$approve('ok');
    await request.$reject('no');
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'friend',
      method: 'approve',
      params: { message_id: 'req-9', approve: true, comment: 'ok' },
    }));
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'friend',
      method: 'approve',
      params: { message_id: 'req-9', approve: false, comment: 'no' },
    }));
    await endpoint.stop();
  });

  it('creates and deletes reactions with emoji_id', async () => {
    const callApi = vi.fn(async () => undefined);
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
      callApi,
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    }, undefined) });
    await endpoint.start();
    endpoint.open();
    const message = {
      conversation: { endpoint: { id: 'test-endpoint', adapter: 'satori' }, kind: 'group' as const, id: 'ch-9' },
      id: 'ch-9:msg-1',
    };
    await expect(endpoint.index.control(endpoint.canonicalId, 'reaction')!.addReaction?.({ message, emoji: 'smile' })).resolves.toBe('smile');
    await endpoint.index.control(endpoint.canonicalId, 'reaction')!.removeReaction?.({ message, reactionId: 'smile' });
    expect(callApi).toHaveBeenNthCalledWith(1, expect.objectContaining({
      resource: 'reaction',
      method: 'create',
      params: { channel_id: 'ch-9', message_id: 'msg-1', emoji_id: 'smile' },
    }));
    expect(callApi).toHaveBeenNthCalledWith(2, expect.objectContaining({
      resource: 'reaction',
      method: 'delete',
      params: { channel_id: 'ch-9', message_id: 'msg-1', emoji_id: 'smile' },
    }));
    expect(JSON.stringify(callApi.mock.calls)).not.toContain('"emoji":');
    await endpoint.stop();
  });

  it('sends outbound payloads via Satori API', async () => {
    const callApi = vi.fn(async () => [{ id: 'out-1' }]);
    const socket = createMockSocket();
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(socket),
      callApi,
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });
    await endpoint.start();
    endpoint.open();
    endpoint.endpoint.ingest({ type: 'login-updated', login: { platform: 'test', user: { id: 'bot-1' } } });
    const messageId = await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'ch-9',
      },
      payload: 'pong',
    });
    expect(messageId).toBe('ch-9:out-1');
    expect(callApi).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'test', userId: 'bot-1', resource: 'message', method: 'create', params: { channel_id: 'ch-9', content: 'pong' } }),
    );
    await endpoint.stop();
  });

  it('maps canonical recall control to Satori message.delete', async () => {
    const callApi = vi.fn(async () => undefined);
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
      callApi,
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });
    await endpoint.start(); endpoint.open();
    endpoint.endpoint.ingest({ type: 'login-updated', login: { platform: 'test', user: { id: 'bot-1' } } });
    const conversation = {
      endpoint: { id: 'test-endpoint', adapter: 'satori' },
      kind: 'group' as const,
      id: 'ch-9',
    };

    await endpoint.index.control(endpoint.canonicalId, 'recall')!.recall?.({ message: { conversation, id: 'inbound-1' } });

    expect(callApi).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'test', userId: 'bot-1', resource: 'message', method: 'delete', params: { channel_id: 'ch-9', message_id: 'inbound-1' } }),
    );
  });

  it('creates webhook endpoint when httpHostToken provided', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createAdapterHarness(defineSatoriAdapter, { platform: 'test', userId: 'bot-1',
        id: 'satori',
        connection: 'webhook',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        token: 'secret',
      }, { name: 'satori', resources: new Map([[httpHostToken.id, http]]) });
    expect(endpoint.endpoint).toBeInstanceOf(SatoriWebhookEndpoint);
  });

  it('handles webhook EVENT and routes messages through OutboundMessageService', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const endpoint = await createEndpointHarness(() => new SatoriWebhookEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      http,
      config: resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
        connection: 'webhook',
        id: 'hook',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        token: 'secret',
      }) as ReturnType<typeof resolveSatoriConfig> & { connection: 'webhook' },
      callApi: vi.fn(async () => [{ id: 'out-1' }]),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway(gateway, undefined) });

    await endpoint.start();
    const { port } = await http.listen();
    endpoint.open();

    const res = await globalThis.fetch(`http://127.0.0.1:${port}/satori/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret',
        'Satori-Opcode': String(SatoriOpcode.EVENT),
      },
      body: JSON.stringify({
        type: 'message-created', login: { platform: 'test', user: { id: 'bot-1' } },
        message: { id: 'msg-1', content: 'from-webhook' },
        channel: { id: 'ch-1', type: 0 },
        user: { id: 'u-1', name: 'alice' },
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: 'ok' });
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'ch-1' }),
      message: expect.objectContaining({ id: 'msg-1' }),
      content: 'from-webhook',
      sender: expect.objectContaining({ id: 'u-1', name: 'alice' }),
    }));

    const messageId = await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'ch-9',
      },
      payload: 'pong',
    });
    expect(messageId).toBe('ch-9:out-1');

    await endpoint.stop();
  });
});

describe('satori webhook auth', () => {
  it('verifySatoriToken compares constant-time and tolerates length mismatch', () => {
    const req = (auth?: string) => ({
      headers: new Headers(auth === undefined ? {} : { authorization: auth }),
    });
    expect(verifySatoriToken(undefined, req())).toBe(false);
    expect(verifySatoriToken(undefined, { ...req(), remoteAddress: '203.0.113.7' })).toBe(false);
    expect(verifySatoriToken(undefined, { ...req(), remoteAddress: '127.0.0.1' })).toBe(true);
    expect(verifySatoriToken('secret', req('Bearer secret'))).toBe(true);
    expect(verifySatoriToken('secret', req('Bearer wrong!'))).toBe(false);
    // 长度不一致不能抛异常（timingSafeEqual 等长前置检查）
    expect(verifySatoriToken('secret', req('Bearer secret-longer'))).toBe(false);
    expect(verifySatoriToken('secret', req())).toBe(false);
  });
});

describe('satori ws heartbeat', () => {
  it('settles start() silently when stop() races the initial connect', async () => {
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: () => createMockSocket(), // 永不 open，模拟连接挂起
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });

    const startPromise = endpoint.start();
    await endpoint.stop();
    // stop-during-connect 视为主动停止：start() 静默 resolve，不拒绝、不武装重连
    await expect(startPromise).resolves.toBeUndefined();
  });

  it('closes the socket after two heartbeat rounds without PONG', async () => {
    vi.useFakeTimers();
    const socket = createMockSocket();
    const closeSpy = vi.fn(() => socket.emit('close', 1000, 'heartbeat timeout'));
    socket.close = closeSpy;
    const endpoint = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
        id: 'test-satori',
        connection: 'ws',
        baseUrl: 'http://127.0.0.1:5140',
        token: 'secret',
        heartbeat_interval: 1_000,
      }),
      createWebSocket: createWsFactory(socket),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined) });
    await endpoint.start();

    // 第 1 轮：发出 PING，未超时
    await vi.advanceTimersByTimeAsync(1_000);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(socket.sent.some((raw) => (JSON.parse(raw) as { op: number }).op === SatoriOpcode.PING))
      .toBe(true);

    // PONG 回包重置计数
    socket.emit('message', JSON.stringify({ op: SatoriOpcode.PONG, body: {} }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(closeSpy).not.toHaveBeenCalled();

    // 连续两轮无回包 → 下一轮心跳主动 close 触发重连
    await vi.advanceTimersByTimeAsync(1_000);
    expect(closeSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    await endpoint.stop();
  });
});


describe('satori endpoint management', () => {
  function createManagementCallApi() {
    return vi.fn(async (
      { resource, method, params = {} }: SatoriApiRequest,
    ): Promise<unknown> => {
      if (resource === 'guild' && method === 'list') {
        if (params.next === 'p2') return { data: [{ id: 'guild-2' }] };
        return { data: [{ id: '1234567890123456789', name: 'Guild' }], next: 'p2' };
      }
      if (resource === 'channel' && method === 'list') {
        if (params.guild_id === 'guild-2') return { data: [] };
        return {
          data: [
            { id: 'ch-text', name: 'general', type: 0 },
            { id: 'ch-voice', name: 'Voice', type: 3 },
            { id: 'ch-cat', name: 'Category', type: 2 },
          ],
        };
      }
      if (resource === 'guild.member' && method === 'list') {
        return {
          data: [
            { user: { id: 'user-1', name: 'alice' }, nick: 'Alice', roles: ['role-1', { id: 'role-2', name: 'Admin' }] },
          ],
        };
      }
      throw new Error(`unexpected api call: ${resource}.${method}`);
    });
  }

  async function createManagementEndpoint(callApi: ReturnType<typeof createManagementCallApi>) {
    return await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      callApi, createWebSocket: createWsFactory(createMockSocket()),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
  }

  it('advertises only implemented management capabilities', async () => {
    const endpoint = await createManagementEndpoint(createManagementCallApi());
    await endpoint.start(); endpoint.open();
    expect(listEndpointManagementCapabilities(endpoint.endpoint)).toEqual([
      'listFriends',
      'listGroups',
      'listChannels',
      'listGroupMembers',
      'approveRequest',
      'rejectRequest',
      'deleteFriend',
    ]);
  });

  it('lists guilds across pages without losing id precision', async () => {
    const callApi = createManagementCallApi();
    const endpoint = await createManagementEndpoint(callApi);
    await endpoint.start(); endpoint.open();
    // id 超 Number.MAX_SAFE_INTEGER，保留原始字符串
    await expect(endpoint.index.management(endpoint.canonicalId)!.listGroups?.()).resolves.toEqual([
      { group_id: '1234567890123456789', name: 'Guild' },
      { group_id: 'guild-2', name: 'guild-2' },
    ]);
    expect(callApi).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'guild', method: 'list', params: { next: 'p2' } }),
    );
  });

  it('lists only text channels with guild parent', async () => {
    const endpoint = await createManagementEndpoint(createManagementCallApi());
    await endpoint.start(); endpoint.open();
    await expect(endpoint.index.management(endpoint.canonicalId)!.listChannels?.()).resolves.toEqual([
      {
        id: 'ch-text',
        name: 'general',
        parent: { type: 'guild', id: '1234567890123456789', name: 'Guild' },
      },
    ]);
  });

  it('lists friends as { user, nick } and ignores the pre-1.3 user shape', async () => {
    const callApi = vi.fn(async ({ resource, method, params = {} }: SatoriApiRequest) => {
      if (resource === 'friend' && method === 'list') {
        if (params.next === 'p2') {
          return { data: [{ user: { id: 'user-2', name: 'bob' } }] };
        }
        return {
          data: [
            { user: { id: 'user-1', name: 'alice', avatar: 'a' }, nick: 'Ali' },
            { id: 'legacy-user', name: 'not a friend resource' },
          ],
          next: 'p2',
        };
      }
      if (resource === 'friend' && method === 'delete') return undefined;
      if (resource === 'friend' && method === 'approve') return undefined;
      throw new Error(`unexpected api call: ${resource}.${method}`);
    });
    const endpoint = await createManagementEndpoint(callApi);
    await endpoint.start();
    endpoint.open();
    await expect(endpoint.index.management(endpoint.canonicalId)!.listFriends?.()).resolves.toEqual([
      { user_id: 'user-1', nickname: 'alice', remark: 'Ali' },
      { user_id: 'user-2', nickname: 'bob', remark: '' },
    ]);
    await endpoint.index.management(endpoint.canonicalId)!.deleteFriend?.({ userId: 'user-1' });
    await endpoint.index.management(endpoint.canonicalId)!.approveRequest?.({ requestId: 'req-1', remark: 'welcome' });
    await endpoint.index.management(endpoint.canonicalId)!.rejectRequest?.({ requestId: 'req-2', reason: 'no' });
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'friend',
      method: 'delete',
      params: { user_id: 'user-1' },
    }));
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'friend',
      method: 'approve',
      params: { message_id: 'req-1', approve: true, comment: 'welcome' },
    }));
    expect(callApi).toHaveBeenCalledWith(expect.objectContaining({
      resource: 'friend',
      method: 'approve',
      params: { message_id: 'req-2', approve: false, comment: 'no' },
    }));
  });

  it('lists guild members in platform shape', async () => {
    const callApi = createManagementCallApi();
    const endpoint = await createManagementEndpoint(callApi);
    await endpoint.start(); endpoint.open();
    await expect(endpoint.index.management(endpoint.canonicalId)!.listGroupMembers?.({ groupId: 'guild-1' })).resolves.toEqual([
      { user: { id: 'user-1', name: 'alice' }, nick: 'Alice', roles: [{ id: 'role-1' }, { id: 'role-2', name: 'Admin' }] },
    ]);
    expect(callApi).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'guild.member', method: 'list', params: { guild_id: 'guild-1' } }),
    );
  });

  it('exposes management on the webhook endpoint too', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new SatoriWebhookEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      http,
      config: resolveSatoriConfig({ platform: 'test', userId: 'bot-1',
        connection: 'webhook',
        id: 'hook',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        token: 'secret',
      }) as ReturnType<typeof resolveSatoriConfig> & { connection: 'webhook' },
      callApi: createManagementCallApi(),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    expect(listEndpointManagementCapabilities(endpoint.endpoint)).toEqual([
      'listFriends',
      'listGroups',
      'listChannels',
      'listGroupMembers',
      'approveRequest',
      'rejectRequest',
      'deleteFriend',
    ]);
  });
});

describe('satori inbound media origins (#1250 第 48 批)', () => {
  it('declares the configured Satori server as the origin whose port media URLs may keep', async () => {
    const h = await createEndpointHarness(() => new SatoriWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'satori'),
      config: baseConfig,
      createWebSocket: createWsFactory(createMockSocket()),
    }), { name: 'satori', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'], gateway: createTestEventGateway({ receive: vi.fn(), send: vi.fn(async () => 'sent') }, undefined) });
    try {
      await h.start();
      expect(h.index.inboundMediaOrigins(h.canonicalId)).toEqual(['http://127.0.0.1:5140']);
    } finally { await h.stop(); }
  });
});

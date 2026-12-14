import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/host-http/node';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import { LineEndpoint } from '../src/endpoint.js';
import {
  formatInboundContent,
  formatOutboundMessages,
  resolveLineConfig,
  verifySignature,
  type LineMessageEvent,
} from '../src/protocol.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];
const CHANNEL_SECRET = 'test-channel-secret';

const userConversation = {
  endpoint: { id: 'test-endpoint', adapter: 'test' },
  kind: 'private' as const,
  id: 'U1234567890abcdef',
};

const baseConfig = resolveLineConfig({
  id: 'test-line-bot',
  channelSecret: CHANNEL_SECRET,
  channelAccessToken: 'test-access-token',
  webhookPath: '/line/webhook',
  apiBaseUrl: 'https://api.line.me',
});

function signBody(body: string, secret = CHANNEL_SECRET): string {
  return createHmac('sha256', secret).update(body, 'utf-8').digest('base64');
}

function textEvent(overrides: Partial<LineMessageEvent> = {}): LineMessageEvent {
  return {
    type: 'message',
    replyToken: 'reply-token-1',
    source: { type: 'user', userId: 'U1234567890abcdef' },
    timestamp: 1_700_000_000_000,
    message: { id: 'msg-1', type: 'text', text: 'hello' },
    ...overrides,
  };
}

function mockFetchOk(messageId = 'sent-1'): ReturnType<typeof vi.fn> {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => '',
    json: async () => ({ sentMessages: [{ id: messageId }] }),
  }));
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

describe('line protocol helpers', () => {
  it('resolves plugin config with defaults', () => {
    const resolved = resolveLineConfig({
      id: 'line-bot',
      channelSecret: 'sec',
      channelAccessToken: 'tok',
    });
    expect(resolved.webhookPath).toBe('/line/webhook');
    expect(resolved.apiBaseUrl).toBe('https://api.line.me');
    expect(resolved.id).toBe('line-bot');
  });

  it('requires expanded endpoint identity and credentials', () => {
    expect(() => resolveLineConfig({
      id: ' ',
      channelSecret: 'sec',
      channelAccessToken: 'tok',
    })).toThrow('LINE endpoint requires a non-empty id');
    expect(() => resolveLineConfig({
      id: 'line-bot',
      channelSecret: ' ',
      channelAccessToken: 'tok',
    })).toThrow('LINE endpoint requires a non-empty channelSecret');
    expect(() => resolveLineConfig({
      id: 'line-bot',
      channelSecret: 'sec',
      channelAccessToken: ' ',
    })).toThrow('LINE endpoint requires a non-empty channelAccessToken');
  });

  it('verifies HMAC-SHA256 signatures', () => {
    const body = '{"events":[]}';
    const signature = signBody(body);
    expect(verifySignature(CHANNEL_SECRET, body, signature)).toBe(true);
    expect(verifySignature(CHANNEL_SECRET, body, 'bad')).toBe(false);
  });

  it('formats inbound content by event type', () => {
    expect(formatInboundContent(textEvent())).toBe('hello');
    expect(formatInboundContent({
      type: 'follow',
      replyToken: 'r',
      source: { type: 'user', userId: 'U1' },
      timestamp: 1,
    })).toBe('[follow]');
    expect(formatInboundContent({
      type: 'message',
      replyToken: 'r',
      source: { type: 'user', userId: 'U1' },
      timestamp: 1,
      message: { id: '1', type: 'image' },
    })).toBe('[image]');
  });

  it('drops a canonical reply segment instead of sending it as [reply] text', () => {
    expect(formatOutboundMessages([
      { type: 'reply', data: { message_id: 'm-1' } },
      { type: 'text', data: { text: 'hi' } },
    ])).toEqual([{ type: 'text', text: 'hi' }]);
  });

  it('formats outbound string and segment payloads', () => {
    expect(formatOutboundMessages('pong')).toEqual([{ type: 'text', text: 'pong' }]);
    expect(formatOutboundMessages([
      { type: 'text', data: { text: 'hi' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } },
    ])).toEqual([
      { type: 'text', text: 'hi' },
      {
        type: 'image',
        originalContentUrl: 'https://example.com/a.png',
        previewImageUrl: 'https://example.com/a.png',
      },
    ]);
  });

  it('drops media segments without a url MediaRef', () => {
    expect(formatOutboundMessages([
      { type: 'image', data: { media: { kind: 'base64', value: 'aGVsbG8=' } } },
      { type: 'audio', data: { media: { kind: 'path', value: '/tmp/a.m4a' } } },
      { type: 'image', data: {} },
    ])).toEqual([]);
  });

  it('truncates outbound messages to LINE limit of 5', () => {
    const payload = Array.from({ length: 7 }, (_, i) => `m${i}`);
    expect(formatOutboundMessages(payload)).toHaveLength(5);
  });
});

describe('line plugin runtime adapter', () => {
  it('POST webhook with valid signature admits via OutboundMessageService when open', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway,
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway(gateway, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const event = textEvent();
    const body = JSON.stringify({ destination: 'Ubot', events: [event] });
    const res = await fetch(`http://127.0.0.1:${port}/line/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Line-Signature': signBody(body),
      },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'OK' });
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'private', id: 'U1234567890abcdef' }),
      message: expect.objectContaining({ id: 'msg-1' }),
      content: 'hello',
      sender: expect.objectContaining({ id: 'U1234567890abcdef' }),
    }));
    await endpoint.stop();
  });

  it('rejects webhook with invalid signature', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: { receive, send: vi.fn(async () => 'sent') },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const body = JSON.stringify({ destination: 'Ubot', events: [textEvent()] });
    const res = await fetch(`http://127.0.0.1:${port}/line/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Line-Signature': 'invalid',
      },
      body,
    });
    expect(res.status).toBe(403);
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('does not admit inbound while closed', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: { receive, send: vi.fn(async () => 'sent') },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    endpoint.endpoint.admit(textEvent());
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('prefers Reply API when replyToken was cached from inbound', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const fetchFn = mockFetchOk('reply-id');
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchFn,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    endpoint.open();
    endpoint.endpoint.admit(textEvent());
    const messageId = await endpoint.send({
      conversation: userConversation,
      payload: 'pong',
    });
    expect(messageId).toBe('reply-id');
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.line.me/v2/bot/message/reply',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"replyToken":"reply-token-1"'),
      }),
    );
    await endpoint.stop();
  });

  it('falls back to Push API without replyToken', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const fetchFn = mockFetchOk('push-id');
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchFn,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    endpoint.open();
    const messageId = await endpoint.send({
      conversation: userConversation,
      payload: 'hi',
    });
    expect(messageId).toBe('push-id');
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.line.me/v2/bot/message/push',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"to":"U1234567890abcdef"'),
      }),
    );
    await endpoint.stop();
  });

  it('falls back to Push API when cached replyToken expired (TTL)', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const fetchFn = mockFetchOk('push-id');
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchFn,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    endpoint.open();
    endpoint.endpoint.admit(textEvent());
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 61_000);
      const messageId = await endpoint.send({ conversation: userConversation, payload: 'pong' });
      expect(messageId).toBe('push-id');
      expect(fetchFn).toHaveBeenCalledWith(
        'https://api.line.me/v2/bot/message/push',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(fetchFn).not.toHaveBeenCalledWith(
        'https://api.line.me/v2/bot/message/reply',
        expect.anything(),
      );
    } finally {
      vi.useRealTimers();
    }
    await endpoint.stop();
  });

  it('does not automatically push after Reply API rejects a token', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const fetchFn = vi.fn(async (url: string) => {
      if (String(url).includes('/message/reply')) {
        return { ok: false, status: 400, text: async () => 'Invalid reply token', json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({ sentMessages: [{ id: 'push-id' }] }),
      };
    });
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: fetchFn,
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    endpoint.open();
    endpoint.endpoint.admit(textEvent());
    await expect(endpoint.send({ conversation: userConversation, payload: 'pong' })).rejects.toMatchObject({ disposition: 'rejected' });
    const calledUrls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(calledUrls.some((url) => url.includes('/message/reply'))).toBe(true);
    expect(calledUrls.some((url) => url.includes('/message/push'))).toBe(false);
    await endpoint.stop();
  });

  it('projects the live platform Client for detached operations', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await createEndpointHarness(() => new LineEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'line'),
      gateway: {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      },
      http,
      config: baseConfig,
      fetch: mockFetchOk(),
    }), { gateway: createTestEventGateway({
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined), capabilities: ['inbound', 'outbound'] });
    await endpoint.start();
    await http.listen();
    expect(endpoint.index.client('test-endpoint', endpoint.canonicalId))
      .toBe(endpoint.endpoint);
    await endpoint.stop();
  });
});

it('passes caller cancellation into the LINE HTTP request and leaves the account available', async () => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }); hosts.push(http);
  let transportSignal: AbortSignal | undefined;
  const fetch = vi.fn((url: string, init?: { signal?: AbortSignal }) => {
    transportSignal = init?.signal;
    if (fetch.mock.calls.length === 1) return new Promise<never>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    return Promise.resolve({ ok: true, status: 200, text: async () => '', json: async () => ({ sentMessages: [{ id: 'fresh' }] }) });
  });
  const endpoint = await createEndpointHarness(() => new LineEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'line'), http, config: baseConfig, fetch }), { capabilities: ['inbound', 'outbound'] });
  await endpoint.start(); const caller = new AbortController();
  const sending = endpoint.send({ conversation: userConversation, signal: caller.signal, payload: 'synthetic reply' }).then(value => ({ value }), error => ({ error }));
  try {
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1)); caller.abort();
    await expect(sending).resolves.toMatchObject({ error: { disposition: 'unknown' } }); expect(transportSignal?.aborted).toBe(true);
    await expect(endpoint.send({ conversation: userConversation, payload: 'fresh reply' })).resolves.toBe('fresh'); expect(fetch).toHaveBeenCalledTimes(2);
  } finally { await endpoint.stop(); await sending; }
});

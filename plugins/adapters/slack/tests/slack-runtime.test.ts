import { slackFixture } from './fixture.js';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/http/node';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import { SlackEndpoint, type SlackSocketLike, type SlackWebClientLike } from '../src/endpoint.js';
import {
  formatInboundContent,
  formatInteractionContent,
  formatOutboundWire,
  formatSlashContent,
  resolveSlackConfig,
  verifySlackSignature,
  type SlackMessageEvent,
} from '../src/protocol.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];
const SIGNING_SECRET = 'test-signing-secret';

const socketConfig = resolveSlackConfig({
  id: 'test-slack-bot',
  token: 'xoxb-test-token',
  appToken: 'xapp-test-token',
  socketMode: true,
});

const httpConfig = resolveSlackConfig({
  id: 'test-slack-http',
  token: 'xoxb-test-token',
  signingSecret: SIGNING_SECRET,
  socketMode: false,
  webhookPath: '/slack/events',
});

function textEvent(overrides: Partial<SlackMessageEvent> = {}): SlackMessageEvent {
  return {
    type: 'message',
    ts: '1700000000.000100',
    channel: 'C001',
    user: 'U001',
    text: 'hello',
    channel_type: 'channel',
    ...overrides,
  };
}

function mockClient(handlers: Partial<SlackWebClientLike> = {}): SlackWebClientLike {
  return {
    auth: {
      test: vi.fn(async () => ({ user_id: 'U_BOT', user: 'bot' })),
    },
    chat: {
      postMessage: vi.fn(async () => ({ ts: '1700000001.000000' })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
    conversations: {
      invite: vi.fn(async () => ({})),
      kick: vi.fn(async () => ({})),
      setTopic: vi.fn(async () => ({})),
      setPurpose: vi.fn(async () => ({})),
      archive: vi.fn(async () => ({})),
      unarchive: vi.fn(async () => ({})),
      rename: vi.fn(async () => ({})),
      members: vi.fn(async () => ({ members: ['U1'] })),
      info: vi.fn(async () => ({ channel: { id: 'C001' } })),
      list: vi.fn(async () => ({ channels: [], response_metadata: { next_cursor: '' } })),
    },
    users: {
      info: vi.fn(async () => ({ user: { id: 'U001' } })),
      list: vi.fn(async () => ({ members: [], response_metadata: { next_cursor: '' } })),
    },
    reactions: {
      add: vi.fn(async () => ({})),
      remove: vi.fn(async () => ({})),
    },
    pins: {
      add: vi.fn(async () => ({})),
      remove: vi.fn(async () => ({})),
    },
    ...handlers,
  };
}

function mockSocket(): SlackSocketLike & {
  emit(event: string, body: unknown): Promise<void>;
} {
  const handlers = new Map<string, Array<(args: { ack: () => Promise<void>; body: unknown }) => void | Promise<void>>>();
  return {
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    async start() {},
    async disconnect() {},
    async emit(event, body) {
      const list = handlers.get(event) ?? [];
      for (const handler of list) {
        await handler({ ack: async () => {}, body });
      }
    },
  };
}

function signBody(body: string, secret = SIGNING_SECRET): { timestamp: string; signature: string } {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const hmac = createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex');
  return { timestamp, signature: `v0=${hmac}` };
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

describe('slack protocol helpers', () => {
  it('resolves socket mode by default', () => {
    const resolved = resolveSlackConfig({
      id: 'slack-bot',
      token: 'xoxb-a',
      appToken: 'xapp-a',
    });
    expect(resolved.mode).toBe('socket');
    expect(resolved.id).toBe('slack-bot');
    expect(resolved.webhookPath).toBe('/slack/events');
  });

  it('selects http mode when socketMode is false', () => {
    const resolved = resolveSlackConfig({
      id: 'slack-bot',
      token: 'xoxb-a',
      signingSecret: 'sec',
      socketMode: false,
    });
    expect(resolved.mode).toBe('http');
  });

  it('requires expanded endpoint identity and bot token', () => {
    expect(() => resolveSlackConfig({
      id: ' ',
      token: 'xoxb-a',
      appToken: 'xapp-a',
    })).toThrow('Slack endpoint requires a non-empty id');
    expect(() => resolveSlackConfig({
      id: 'slack-bot',
      token: ' ',
      appToken: 'xapp-a',
    })).toThrow('Slack endpoint requires a non-empty token');
  });

  it('requires appToken for socket mode', () => {
    expect(() => resolveSlackConfig({ id: 'slack-bot', token: 'xoxb-a', socketMode: true })).toThrow(/appToken/);
  });

  it('requires signingSecret for http mode', () => {
    expect(() => resolveSlackConfig({ id: 'slack-bot', token: 'xoxb-a', socketMode: false })).toThrow(/signingSecret/);
  });

  it('formats inbound / interaction / slash content', () => {
    expect(formatInboundContent(textEvent())).toBe('hello');
    expect(formatInboundContent(textEvent({ text: '*bold*' }))).toBe('**bold**');
    expect(formatInteractionContent({
      type: 'block_actions',
      user: { id: 'U1' },
      actions: [{ type: 'button', action_id: 'vote_yes', block_id: 'b1', text: { type: 'plain_text', text: 'Yes' } }],
    })).toBe('[action: vote_yes Yes]');
    expect(formatSlashContent({
      token: 't',
      team_id: 'T',
      channel_id: 'C',
      channel_name: 'general',
      user_id: 'U',
      user_name: 'alice',
      command: '/ping',
      text: 'world',
      response_url: 'https://hooks.slack.com/x',
      trigger_id: 'trig',
    })).toBe('/ping world');
  });

  it('formats outbound wire text and mentions', () => {
    expect(formatOutboundWire('pong').text).toBe('pong');
    expect(formatOutboundWire([
      { type: 'at', data: { id: 'U123' } },
      { type: 'text', data: { text: ' hi' } },
    ]).text).toBe('<@U123> hi');
  });

  it('verifies Slack request signatures', () => {
    const body = '{"type":"event_callback"}';
    const { timestamp, signature } = signBody(body);
    expect(verifySlackSignature(SIGNING_SECRET, body, timestamp, signature)).toBe(true);
    expect(verifySlackSignature(SIGNING_SECRET, body, timestamp, 'v0=bad')).toBe(false);
  });
});

describe('slack plugin runtime adapter (socket)', () => {
  it.each([
    { label: 'reply in a thread', inboundThread: '1700000000.000001', callbackThread: '1700000000.000001', expectedThread: '1700000000.000001' },
    { label: 'ordinary channel message', inboundThread: undefined, callbackThread: undefined, expectedThread: undefined },
    { label: 'thread root represented as its own timestamp', inboundThread: '1700000000.000100', callbackThread: '1700000001.000000', expectedThread: undefined },
  ])('preserves complete conversation identity from $label to its callback', async ({ inboundThread, callbackThread, expectedThread }) => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = mockSocket();
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => socket
  }, () => mockClient(), gateway, undefined);
    try {
      await endpoint.start(); endpoint.open();
      await socket.emit('slack_event', { type: 'event_callback', event: textEvent({ ...(inboundThread ? { thread_ts: inboundThread } : {}) }) });
      await socket.emit('interactive', { type: 'block_actions', user: { id: 'U001' }, channel: { id: 'C001' },
        message: { ts: '1700000001.000000', ...(callbackThread ? { thread_ts: callbackThread } : {}) },
        actions: [{ type: 'button', action_id: 'button', block_id: 'row', value: 'question:token:0', action_ts: '1700000002.000000' }],
      });
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
      const original = receive.mock.calls[0]![0]; const callback = receive.mock.calls[1]![0];
      expect(callback.conversation).toEqual(original.conversation);
      expect(callback.message?.conversation).toEqual(original.conversation);
      expect(callback.conversation.threadId).toBe(expectedThread);
      expect(callback.metadata?.threadTs).toBe(expectedThread);
      expect(callback.segments).toEqual([{ type: 'action', data: {
        id: '1700000002.000000', payload: 'question:token:0', sourceMessageId: '1700000001.000000',
      } }]);
      await socket.emit('interactive', { type: 'block_actions', user: { id: 'U001' }, channel: { id: 'C002' },
        message: { ts: '1700000001.000000', ...(callbackThread ? { thread_ts: callbackThread } : {}) },
        actions: [{ type: 'button', action_id: 'button', block_id: 'row', value: 'question:token:0' }],
      });
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(3));
      expect(receive.mock.calls[2]![0].conversation).toMatchObject({ kind: 'group', id: 'C002' });
      expect(receive.mock.calls[2]![0].conversation).not.toEqual(original.conversation);
    } finally { await endpoint.stop(); }
  });

  it('admits socket events via OutboundMessageService when open', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const socket = mockSocket();
    const client = mockClient();
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => socket
  }, () => client, gateway, undefined);
    await endpoint.start();
    endpoint.open();

    await socket.emit('slack_event', {
      type: 'event_callback',
      event: textEvent(),
    });

    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'C001' }),
      message: expect.objectContaining({ id: '1700000000.000100' }),
      content: 'hello',
      sender: expect.objectContaining({ id: 'U001' }),
    }));
    await endpoint.stop();
  });

  it('does not admit inbound while closed', async () => {
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => mockSocket()
  }, () => mockClient(), { receive, send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    endpoint.endpoint.admit(textEvent());
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('sends via chat.postMessage', async () => {
    const client = mockClient();
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => mockSocket()
  }, () => client, {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined);
    await endpoint.start();
    endpoint.open();
    const id = await endpoint.send({
      conversation: {
        endpoint: { id: 'test-endpoint', adapter: 'test' },
        kind: 'group',
        id: 'C001',
      },
      payload: 'pong',
    });
    expect(id).toBe('C001:1700000001.000000');
    expect(client.chat.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'C001' }),
    );
    await endpoint.stop();
  });

  it('maps canonical message controls to Slack chat and reaction APIs', async () => {
    const client = mockClient();
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => mockSocket()
  }, () => client, {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined);
    await endpoint.start();
    const conversation = {
      endpoint: { id: 'test-endpoint', adapter: 'slack' },
      kind: 'channel' as const,
      id: 'C001',
    };
    const message = { conversation, id: '1700000001.000000' };

    await endpoint.control.recall?.({ message: message });
    await expect(endpoint.control.edit?.({ message: message, content: 'updated' })).resolves.toBe(message.id);
    await expect(endpoint.control.addReaction?.({ message: message, emoji: ':thumbsup:' })).resolves.toBe('thumbsup');
    await endpoint.control.removeReaction?.({ message: message, reactionId: 'thumbsup' });

    expect(client.chat.delete).toHaveBeenCalledWith({ channel: 'C001', ts: message.id });
    expect(client.chat.update).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'C001',
      ts: message.id,
      text: 'updated',
    }));
    expect(client.reactions.add).toHaveBeenCalledWith({
      channel: 'C001', timestamp: message.id, name: 'thumbsup',
    });
    expect(client.reactions.remove).toHaveBeenCalledWith({
      channel: 'C001', timestamp: message.id, name: 'thumbsup',
    });
    await endpoint.stop();
  });

  it('registers agent endpoint on start', async () => {
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig,
    createSocket: () => mockSocket()
  }, () => mockClient(), {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined);
    await endpoint.start();
    const client = endpoint.index.clientById<SlackEndpoint>(endpoint.canonicalId);
    expect((await client.conversations.members({ channel: 'C001' })).members).toEqual(['U1']);
    await endpoint.stop();
  });
});

describe('slack plugin runtime adapter (http)', () => {
  it('POST events with valid signature admits via OutboundMessageService when open', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: true, value: 'ok' }));
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    http,
    config: httpConfig
  }, () => mockClient(), { receive, send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const body = JSON.stringify({
      type: 'event_callback',
      event: textEvent(),
    });
    const { timestamp, signature } = signBody(body);
    const res = await fetch(`http://127.0.0.1:${port}/slack/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': timestamp,
        'X-Slack-Signature': signature,
      },
      body,
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ kind: 'group', id: 'C001' }),
      content: 'hello',
    }));
    await endpoint.stop();
  });

  it('rejects invalid signature', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => Object.freeze({ matched: false }));
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    http,
    config: httpConfig
  }, () => mockClient(), { receive, send: vi.fn(async () => 'sent') }, undefined);
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const body = JSON.stringify({ type: 'event_callback', event: textEvent() });
    const res = await fetch(`http://127.0.0.1:${port}/slack/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-Slack-Signature': 'v0=invalid',
      },
      body,
    });
    expect(res.status).toBe(401);
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop();
  });

  it('answers url_verification challenge', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    http,
    config: httpConfig
  }, () => mockClient(), {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined);
    await endpoint.start();
    const { port } = await http.listen();

    const body = JSON.stringify({ type: 'url_verification', challenge: 'ch-123', token: 't' });
    const { timestamp, signature } = signBody(body);
    const res = await fetch(`http://127.0.0.1:${port}/slack/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': timestamp,
        'X-Slack-Signature': signature,
      },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: 'ch-123' });
    await endpoint.stop();
  });
});

describe('slack messageChannelMap LRU', () => {
  it('evicts the oldest entries beyond 1024', async () => {
    const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    config: socketConfig
  }, () => mockClient(), {
        receive: vi.fn(async () => Object.freeze({ matched: false })),
        send: vi.fn(async () => 'sent'),
      }, undefined);
    for (let i = 0; i < 1100; i += 1) {
      endpoint.endpoint.trackMessageChannel(`1700000000.${String(i).padStart(6, '0')}`, 'C001');
    }
    // 最早写入的 76 条已被淘汰
    expect(endpoint.endpoint.resolveMessageRef('1700000000.000000')).toBeNull();
    expect(endpoint.endpoint.resolveMessageRef('1700000000.000075')).toBeNull();
    // 最新写入的仍可解析
    expect(endpoint.endpoint.resolveMessageRef('1700000000.001099')).toEqual({
      channel: 'C001',
      ts: '1700000000.001099',
    });
    // 重复 track 同一条刷新热度，不重复计数
    endpoint.endpoint.trackMessageChannel('1700000000.001099', 'C001');
    endpoint.endpoint.trackMessageChannel('1700000001.000000', 'C001');
    expect(endpoint.endpoint.resolveMessageRef('1700000000.001099')).toEqual({
      channel: 'C001',
      ts: '1700000000.001099',
    });
  });
});

it('preserves canonical markdown/share and button payload for Slack', () => {
  const wire = formatOutboundWire([{ type: 'markdown', data: { content: '**bold**' } }, { type: 'share', data: { title: 'Link', url: 'https://example.com', description: 'Details', image: 'https://example.com/image.png' } }, { type: 'keyboard', data: { rows: [[{ label: 'Yes', payload: 'canonical-callback' }]] } }]);
  expect(wire.text).toBe('**bold**');
  expect(wire.attachments[0]).toMatchObject({ title: 'Link', title_link: 'https://example.com', text: 'Details', image_url: 'https://example.com/image.png' });
  expect(wire.blocks[0]).toMatchObject({ elements: [{ value: 'canonical-callback' }] });
});
it('admits Slack button values as canonical action segments', async () => {
  const receive = vi.fn(async () => Object.freeze({ matched: true }));
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }); hosts.push(http);
  const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), adapterFeature, 'slack'),
    http,
    config: httpConfig
  }, () => mockClient(), { receive, send: vi.fn(async () => 'sent') }, undefined);
  await endpoint.start(); endpoint.open();
  endpoint.endpoint.admitInteraction({ type: 'block_actions', user: { id: 'U1' }, channel: { id: 'C1' }, message: { ts: 'source' }, actions: [{ type: 'button', action_id: 'generated-id', block_id: 'row', value: 'canonical-callback', action_ts: 'action' }] });
  await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(expect.objectContaining({ segments: [{ type: 'action', data: { id: 'action', payload: 'canonical-callback', sourceMessageId: 'source' } }] })));
  await endpoint.stop();
});

it('ends a pending native upload wait without posting text after its late completion', async () => {
  const client = mockClient();
  const endpoint = await slackFixture({ id: capabilityId(rootPluginId(), adapterFeature, 'slack'), config: socketConfig, createSocket: () => mockSocket() }, () => client);
  await endpoint.start(); const caller = new AbortController();
  let finish!: (value: never) => void;
  const upload = vi.spyOn(endpoint.endpoint, 'filesUploadV2').mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const sending = endpoint.send({ conversation: { endpoint: { adapter: 'slack', id: endpoint.canonicalId }, kind: 'group', id: 'C001' },
    signal: caller.signal, payload: [{ type: 'image', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } }] }).then(value => ({ value }), error => ({ error }));
  try {
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1)); caller.abort();
    let outcome: Awaited<typeof sending> | undefined; void sending.then(value => { outcome = value; });
    await vi.waitFor(() => expect(outcome).toMatchObject({ error: { disposition: 'unknown' } }), { timeout: 200 });
    finish({ ok: true } as never); await Promise.resolve(); await Promise.resolve(); expect(client.chat.postMessage).not.toHaveBeenCalled();
    await expect(endpoint.send({ conversation: { endpoint: { adapter: 'slack', id: endpoint.canonicalId }, kind: 'group', id: 'C001' }, payload: 'fresh reply' })).resolves.toBe('C001:1700000001.000000');
  } finally { finish({ ok: true } as never); await endpoint.stop(); await sending; }
});
it('cancels a retained Slack control owner while leaving native account state usable', async () => {
  const client = mockClient(); const endpoint = await slackFixture({ id: capabilityId(rootPluginId(), adapterFeature, 'slack'), config: socketConfig, createSocket: () => mockSocket() }, () => client);
  await endpoint.start(); const source = new AbortController(); let finish!: (value: never) => void;
  vi.mocked(client.chat.delete).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const recalling = endpoint.index.control(endpoint.canonicalId, 'recall', { signal: source.signal })!.recall!({
    message: { conversation: { endpoint: { adapter: 'slack', id: endpoint.canonicalId }, kind: 'group', id: 'C001' }, id: '1700000001.000000' },
  }).then(() => ({ success: true }), error => ({ error }));
  try {
    await vi.waitFor(() => expect(client.chat.delete).toHaveBeenCalledTimes(1)); source.abort();
    let outcome: Awaited<typeof recalling> | undefined; void recalling.then(value => { outcome = value; });
    await vi.waitFor(() => expect(outcome).toMatchObject({ error: { disposition: 'unknown' } }), { timeout: 200 });
    finish({ ok: true } as never); expect(endpoint.transportState).toBe('open');
  } finally { finish({ ok: true } as never); await endpoint.stop(); await recalling; }
});

it('delivers a clicked quick reply as the text the user would have typed', async () => {
  const receive = vi.fn(async () => Object.freeze({ matched: true }));
  const socket = mockSocket();
  const endpoint = await slackFixture({ id: capabilityId(rootPluginId(), adapterFeature, 'slack'), config: socketConfig, createSocket: () => socket },
    () => mockClient(), { receive, send: vi.fn(async () => 'sent') }, undefined);
  await endpoint.start(); endpoint.open();
  try {
    const [row] = formatOutboundWire([{ type: 'keyboard', data: { rows: [[
      { id: 'reply-1', label: '帮助', payload: '/help', mode: 'command', command: { enter: true } },
      { id: 'again', label: '再来一局', payload: 'ttt:s1:new', mode: 'command' },
      { id: 'plain', label: '投票', payload: 'vote' },
    ]] } }]).blocks as Array<{ elements: Array<{ action_id: string; value: string }> }>;
    for (const [index, button] of row!.elements.entries()) {
      await socket.emit('interactive', { type: 'block_actions', user: { id: 'U1' }, channel: { id: 'C1' }, message: { ts: 'source' },
        actions: [{ type: 'button', block_id: 'row', action_ts: `${index}`, ...button }] });
    }
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(3));
    const [quick, game, callback] = receive.mock.calls.map(call => (call as unknown[])[0]);
    // The action segment stays: a click never answers a pending confirmation or approval by its text.
    expect(quick).toMatchObject({ content: '/help', mentioned: true, metadata: { actionId: 'reply-1' },
      segments: [{ type: 'action', data: { payload: '/help' } }, { type: 'text', data: { text: '/help' } }] });
    expect(game).toMatchObject({ content: '[action: again 再来一局]', segments: [{ type: 'action', data: { payload: 'ttt:s1:new' } }] });
    expect(game).not.toHaveProperty('mentioned');
    expect(callback).toMatchObject({ content: '[action: plain 投票]' });
    expect(callback).not.toHaveProperty('mentioned');
  } finally { await endpoint.stop(); }
});

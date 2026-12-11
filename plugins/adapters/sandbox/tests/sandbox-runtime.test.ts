import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { getProcessPeerRegistry } from 'zhin.js/adapter';
import { endpointRuntimeOf } from '../../../../packages/im/adapter/src/endpoint-specification.js';
import { createHttpHost } from '@zhin.js/host-http/node';
import type { OutboundMessageService } from '@zhin.js/core/runtime';
import type { ConversationRef } from '@zhin.js/im-contract';
import { createSandboxReadinessGate, SandboxWsEndpoint } from '../src/endpoint.js';
import {
  formatSandboxOutbound,
  parseSandboxInboundPayload,
  parseSandboxWsPayload,
  resolveSandboxEndpoint,
} from '../src/protocol.js';
import { sandboxOperations } from './sandbox-operations.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: ReturnType<typeof createHttpHost>[] = [];
const endpointKey = String(capabilityId(rootPluginId(), adapterFeature, 'sandbox'));

function sandboxConversation(id: string, kind: ConversationRef['kind'] = 'private'): ConversationRef {
  return {
    endpoint: { id: endpointKey, adapter: 'sandbox' },
    kind,
    id,
  };
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

describe('sandbox plugin runtime adapter', () => {
  it('reports the configured bot id as its synthetic account and revokes it on stop', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const gateway: OutboundMessageService = {
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    };
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults: resolveSandboxEndpoint({ id: 'self-bot', owner: 'sandbox-user' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    expect(endpoint.index.connection('sandbox', endpoint.canonicalId)?.selfUserId).toBeUndefined();
    await endpoint.start();
    expect(endpoint.index.connection('sandbox', endpoint.canonicalId)?.selfUserId).toBeUndefined();
    endpoint.open();
    expect(endpoint.index.connection('sandbox', endpoint.canonicalId)?.selfUserId).toBe('self-bot');
    expect(getProcessPeerRegistry().selfOf(endpoint.canonicalId)).toBe('self-bot');
    await endpoint.stop();
    expect(endpoint.index.connection('sandbox', endpoint.canonicalId)?.selfUserId).toBeUndefined();
    expect(getProcessPeerRegistry().isReady(endpoint.canonicalId)).toBe(false);
  });

  it('keeps the replacement path claim when the previous HMR endpoint stops', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const ws = vi.spyOn(http, 'ws');
    const gateway: OutboundMessageService = {
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    };
    const createEndpoint = async (id: string) => await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, `sandbox-${id}`),
      http,
      defaults: resolveSandboxEndpoint({ id, owner: 'sandbox-user' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });

    const previous = await createEndpoint('demo-bot');
    const replacement = await createEndpoint('demo-bot');
    await previous.start();
    await replacement.start();
    await previous.stop();

    const other = await createEndpoint('other-bot');
    await other.start();
    // Each account serves its own `/sandbox/<id>` & `/chat/<id>`; the first one also `/sandbox` & `/chat` (#1250).
    expect(ws.mock.calls.map(([path]) => path)).toEqual([
      '/sandbox', '/chat', '/sandbox/demo-bot', '/chat/demo-bot',
      '/sandbox', '/chat', '/sandbox/demo-bot', '/chat/demo-bot',
      '/sandbox/other-bot', '/chat/other-bot',
    ]);

    await replacement.stop();
    await other.stop();
  });

  it('shares a delayed readiness probe and lets callers suppress stale delivery', async () => {
    let resolveProbe: ((status: {
      available: boolean;
      provider: 'docker';
      message: string;
    }) => void) | undefined;
    const probe = vi.fn(() => new Promise<{
      available: boolean;
      provider: 'docker';
      message: string;
    }>((resolve) => {
      resolveProbe = resolve;
    }));
    const gate = createSandboxReadinessGate(probe);
    const staleDelivery = vi.fn();
    const currentDelivery = vi.fn();
    let firstConnectionIsCurrent = true;

    gate.afterProbe(() => undefined);
    gate.afterProbe((status) => {
      if (firstConnectionIsCurrent) staleDelivery(status);
    });
    gate.afterProbe(currentDelivery);

    expect(probe).toHaveBeenCalledTimes(1);
    firstConnectionIsCurrent = false;
    resolveProbe?.({ available: true, provider: 'docker', message: 'Docker test' });
    await vi.waitFor(() => expect(currentDelivery).toHaveBeenCalledTimes(1));
    expect(staleDelivery).not.toHaveBeenCalled();

    gate.afterProbe(() => undefined);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('routes websocket messages through OutboundMessageService', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    let markReceived: () => void = () => {};
    const received = new Promise<void>((resolve) => {
      markReceived = resolve;
    });
    const receive = vi.fn(async () => {
      markReceived();
      return Object.freeze({ matched: true, value: 'pong' });
    });
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const defaults = resolveSandboxEndpoint({ id: 'demo-bot', owner: 'sandbox-user' });
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults,
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    try {
      await new Promise<void>((resolve, reject) => {
        client.once('open', () => {
          client.send(JSON.stringify({
            type: 'group',
            id: 'workspace-room',
            messageId: 'msg-client-1',
            text: 'hello sandbox',
            agentRun: {
              workingDirectory: '/workspace/app',
              safetyMode: 'read-only',
              approvalMode: 'auto',
              networkAccess: false,
            },
          }));
          resolve();
        });
        client.once('error', reject);
      });
      await received;
    } finally {
      client.close();
    }

    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: sandboxConversation('workspace-room', 'group'),
      message: { conversation: sandboxConversation('workspace-room', 'group'), id: 'msg-client-1' },
      content: 'hello sandbox',
      sender: expect.objectContaining({ id: '~sim:sandbox-user' }),
      metadata: expect.objectContaining({
        sandboxAgentRun: {
          workingDirectory: '/workspace/app',
          safetyMode: 'read-only',
          approvalMode: 'auto',
          networkAccess: false,
        },
      }),
    }));
  });

  it.each([
    { label: 'text', outbound: 'pong' },
    { label: 'segments', outbound: [{ type: 'text', data: { text: 'pong' } }] },
    { label: 'legacy envelope', outbound: { content: [{ type: 'text', data: { text: 'pong' } }], messageId: 'legacy-message-id' } },
    { label: 'envelope without an explicit ID', outbound: { content: [{ type: 'text', data: { text: 'pong' } }], messageId: undefined } },
    { label: 'envelope with an empty ID', outbound: { content: [{ type: 'text', data: { text: 'pong' } }], messageId: '' } },
    { label: 'envelope with a whitespace ID', outbound: { content: [{ type: 'text', data: { text: 'pong' } }], messageId: '  ' } },
  ])('keeps the receipt and websocket message IDs consistent for $label', async ({ outbound }) => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const gateway: OutboundMessageService = {
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    };
    const defaults = resolveSandboxEndpoint({ id: 'demo-bot', owner: 'sandbox-user' });
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults,
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    let messageId: string | undefined;
    const payload = await new Promise<string>((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
      const timer = setTimeout(() => reject(new Error('timeout waiting for websocket reply')), 3000);
      let retry: ReturnType<typeof setTimeout> | undefined;
      client.once('open', () => {
        const sendWhenAccepted = async () => {
          try {
            messageId = await endpoint.send({ conversation: sandboxConversation('sandbox-user'), payload: outbound });
          } catch (error) {
            if (!(error instanceof Error) || error.message !== 'Sandbox Endpoint has no live connection') {
              clearTimeout(timer);
              reject(error);
              return;
            }
            retry = setTimeout(sendWhenAccepted, 10);
          }
        };
        sendWhenAccepted();
      });
      client.on('message', (data) => {
        const parsed = JSON.parse(String(data)) as {
          content?: Array<{ type: string; data?: { text?: string } }>;
        };
        const text = parsed.content?.[0]?.data?.text;
        if (text !== 'pong') return;
        clearTimeout(timer);
        if (retry) clearTimeout(retry);
        client.close();
        resolve(String(data));
      });
      client.once('error', (error) => {
        clearTimeout(timer);
        if (retry) clearTimeout(retry);
        reject(error);
      });
    });

    expect(JSON.parse(payload).content).toEqual([
      { type: 'text', data: { text: 'pong' } },
    ]);
    expect(messageId).toEqual(expect.any(String));
    expect(messageId!.trim().length).toBeGreaterThan(0);
    expect(JSON.parse(payload).messageId).toBe(messageId);
    if (typeof outbound === 'object' && 'messageId' in outbound && outbound.messageId?.trim()) {
      expect(messageId).toBe(outbound.messageId);
    }
  });

  it('keeps sandbox payload parsing stable', () => {
    const parsed = parseSandboxWsPayload(JSON.stringify({ text: 'ping', messageId: 'msg-client-1' }));
    expect(parsed.text).toBe('ping');
    expect(parsed.type).toBe('private');
    expect(parsed.messageId).toBe('msg-client-1');
    expect(parseSandboxWsPayload(JSON.stringify({ text: 'ping', messageId: '../bad id' })))
      .not.toHaveProperty('messageId');
  });

  it('drops malformed run policies instead of forwarding arbitrary metadata', () => {
    expect(parseSandboxWsPayload(JSON.stringify({ text: 'ping', agentRun: 'root please' })))
      .not.toHaveProperty('agentRun');
  });

  it('resolves the expanded endpoint identity and owner', () => {
    const resolved = resolveSandboxEndpoint({
      id: 'expanded-bot',
      owner: 'expanded-user',
    });
    expect(resolved.id).toBe('expanded-bot');
    expect(resolved.owner).toBe('expanded-user');
    expect(resolved.randomNamePerConnection).toBe(false);
  });

  it('keeps the default endpoint id stable across reconnects', () => {
    const resolved = resolveSandboxEndpoint({});
    expect(resolved.id).toBe('sandbox-bot');
    expect(resolved.randomNamePerConnection).toBe(false);
  });

  it('resolves stream defaults, explicit opt-out and a configured flush interval', () => {
    expect(resolveSandboxEndpoint({})).toMatchObject({ streaming: true, streamingIntervalMs: 500 });
    expect(resolveSandboxEndpoint({ streaming: false, streamingIntervalMs: 750 })).toMatchObject({ streaming: false, streamingIntervalMs: 750 });
    expect(() => resolveSandboxEndpoint({ streamingIntervalMs: -1 })).toThrow();
    expect(() => resolveSandboxEndpoint({ streamingIntervalMs: Number.NaN })).toThrow();
  });

  it('does not expose the incremental port when streaming is explicitly disabled', () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const endpoint = new SandboxWsEndpoint({ id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'), http,
      defaults: resolveSandboxEndpoint({ streaming: false }) });
    expect(endpointRuntimeOf(endpoint).streaming).toBeUndefined();
  });

  it('only admits principals holding endpoint.operate to the sandbox socket', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const user = (id: string, permissions: readonly string[]) => Object.freeze({
      kind: 'user' as const, userId: id, username: id, displayName: id, credentialId: `${id}-session`,
      grants: [{ role: id, scope: { kind: 'global' as const }, permissions }], roles: [id],
    });
    const sessions: Record<string, ReturnType<typeof user>> = {
      'viewer-session': user('viewer', ['status.view', 'endpoint.view']),
      'operator-session': user('operator', ['endpoint.view', 'endpoint.operate']),
    };
    http.tokenRegistry.useAccessProvider({ initialized: () => true, authenticate: async token => sessions[token] ?? null });
    const receive = vi.fn(async () => Object.freeze({ matched: true }));
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults: resolveSandboxEndpoint({ id: 'rbac-bot', owner: 'sandbox-user' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();
    const outcome = (query: string) => new Promise<'opened' | 'rejected'>((resolve) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox${query}`);
      client.once('open', () => { client.close(); resolve('opened'); });
      client.once('error', () => resolve('rejected'));
    });
    expect(await outcome('')).toBe('rejected');
    expect(await outcome('?token=viewer-session')).toBe('rejected');
    expect(await outcome('?token=operator-session')).toBe('opened');
    expect(receive).not.toHaveBeenCalled();
  });

  it('isolates multiple endpoints on separate websocket paths', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receiveA = vi.fn(async () => Object.freeze({ matched: false }));
    const receiveB = vi.fn(async () => Object.freeze({ matched: false }));
    const gatewayA: OutboundMessageService = { receive: receiveA, send: vi.fn(async () => 'sent') };
    const gatewayB: OutboundMessageService = { receive: receiveB, send: vi.fn(async () => 'sent') };
    const endpointA = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults: resolveSandboxEndpoint({ id: 'alpha-bot', owner: 'user-a' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gatewayA, undefined) });
    const endpointB = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults: resolveSandboxEndpoint({ id: 'beta-bot', owner: 'user-b' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gatewayB, undefined) });
    await endpointA.start();
    endpointA.open();
    await endpointB.start();
    endpointB.open();
    const { port } = await http.listen();

    // First endpoint keeps /sandbox; the second is isolated on /sandbox/beta-bot.
    const clientA = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    const clientB = new WebSocket(`ws://127.0.0.1:${port}/sandbox/beta-bot`);
    await new Promise<void>((resolve, reject) => {
      let opened = 0;
      const timer = setTimeout(() => reject(new Error('timeout waiting for ws open')), 3000);
      const onOpen = () => {
        opened += 1;
        if (opened === 2) {
          clearTimeout(timer);
          resolve();
        }
      };
      clientA.once('open', onOpen);
      clientB.once('open', onOpen);
      clientA.once('error', reject);
      clientB.once('error', reject);
    });

    clientA.send(JSON.stringify({ text: 'to-alpha' }));
    clientB.send(JSON.stringify({ text: 'to-beta' }));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting for receives')), 3000);
      const interval = setInterval(() => {
        if (receiveA.mock.calls.length > 0 && receiveB.mock.calls.length > 0) {
          clearInterval(interval);
          clearTimeout(timer);
          resolve();
        }
      }, 20);
    });

    // No cross-talk: each gateway saw exactly its own message (endpointId
    // distinguishes them — both test endpoints share one CapabilityId).
    expect(receiveA).toHaveBeenCalledTimes(1);
    expect(receiveA).toHaveBeenCalledWith(expect.objectContaining({
      conversation: sandboxConversation('sandbox-user'),
      content: 'to-alpha',
      endpointId: 'alpha-bot',
    }));
    expect(receiveB).toHaveBeenCalledTimes(1);
    expect(receiveB).toHaveBeenCalledWith(expect.objectContaining({
      conversation: sandboxConversation('sandbox-user'),
      content: 'to-beta',
      endpointId: 'beta-bot',
    }));

    // Outbound reaches only the endpoint's own connection.
    endpointA.send({ conversation: sandboxConversation('sandbox-user'), payload: 'reply-alpha' });
    endpointB.send({ conversation: sandboxConversation('sandbox-user'), payload: 'reply-beta' });
    const [wireA, wireB] = await Promise.all([
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout alpha reply')), 3000);
        clientA.on('message', (data) => {
          const parsed = JSON.parse(String(data)) as { content?: Array<{ data?: { text?: string } }> };
          if (parsed.content?.[0]?.data?.text === 'reply-alpha') {
            clearTimeout(timer);
            resolve(String(data));
          }
        });
      }),
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout beta reply')), 3000);
        clientB.on('message', (data) => {
          const parsed = JSON.parse(String(data)) as { content?: Array<{ data?: { text?: string } }> };
          if (parsed.content?.[0]?.data?.text === 'reply-beta') {
            clearTimeout(timer);
            resolve(String(data));
          }
        });
      }),
    ]);
    expect(JSON.parse(wireA).bot).toBe('alpha-bot');
    expect(JSON.parse(wireB).bot).toBe('beta-bot');

    clientA.close();
    clientB.close();
    await endpointA.stop();
    await endpointB.stop();
  });

  it('passes through already-wrapped outbound envelopes', () => {
    const wire = formatSandboxOutbound({
      type: 'message',
      content: [{ type: 'text', data: { text: 'hi' } }],
      timestamp: 42,
    });
    expect(JSON.parse(wire)).toEqual({
      type: 'message',
      content: [{ type: 'text', data: { text: 'hi' } }],
      timestamp: 42,
    });
  });

  it('sends canonical url media segments directly', () => {
    const wire = formatSandboxOutbound([
      { type: 'text', data: { text: '看图' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } },
    ]);
    expect(JSON.parse(wire).content).toEqual([
      { type: 'text', data: { text: '看图' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } },
    ]);
  });

  it('inlines canonical base64 media with a base64:// prefix', () => {
    const wire = formatSandboxOutbound([
      { type: 'image', data: { media: { kind: 'base64', value: 'aGk=', mime_type: 'image/png' } } },
    ]);
    expect(JSON.parse(wire).content).toEqual([
      {
        type: 'image',
        data: {
          media: { kind: 'base64', value: 'base64://image/png;base64,aGk=', mime_type: 'image/png' },
        },
      },
    ]);
  });

  it('materializes canonical path media from disk into base64', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zhin-sandbox-media-'));
    try {
      const file = join(dir, 'a.png');
      writeFileSync(file, Buffer.from('hi'));
      const wire = formatSandboxOutbound([
        { type: 'image', data: { media: { kind: 'path', value: file, mime_type: 'image/png' } } },
      ]);
      expect(JSON.parse(wire).content).toEqual([
        {
          type: 'image',
          data: {
            media: { kind: 'base64', value: 'base64://image/png;base64,aGk=', mime_type: 'image/png' },
          },
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops media segments without a canonical data.media ref', () => {
    // legacy 形状（data.url / data.base64）不再可读，warn + 丢弃
    const wire = formatSandboxOutbound([
      { type: 'text', data: { text: 'hi' } },
      { type: 'image', data: { url: 'https://example.com/a.png' } },
      { type: 'video', data: { base64: 'aGk=' } },
    ]);
    expect(JSON.parse(wire).content).toEqual([
      { type: 'text', data: { text: 'hi' } },
    ]);
  });

  it('drops unsupported file-kind media and normalizes envelope content', () => {
    const wire = formatSandboxOutbound({
      type: 'message',
      content: [
        { type: 'file', data: { media: { kind: 'file', value: 'opaque-file-id' } } },
        { type: 'audio', data: { media: { kind: 'url', value: 'https://example.com/a.mp3' } } },
      ],
      timestamp: 42,
    });
    expect(JSON.parse(wire)).toEqual({
      type: 'message',
      content: [
        { type: 'audio', data: { media: { kind: 'url', value: 'https://example.com/a.mp3' } } },
      ],
      timestamp: 42,
    });
  });

  it('keeps existing fixed-name clients when another one connects', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const gateway: OutboundMessageService = {
      receive: vi.fn(async () => Object.freeze({ matched: false })),
      send: vi.fn(async () => 'sent'),
    };
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'), http, defaults: resolveSandboxEndpoint({ id: 'demo-bot', owner: 'sandbox-user' }),
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();
    const first = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    const second = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    try {
      // 服务端接入先于客户端处理升级响应；等待两端真实 open 后再验证连接保留。
      await Promise.all([once(first, 'open'), once(second, 'open')]);
      await vi.waitFor(() => expect(endpoint.endpoint.connections()).toHaveLength(2));
      expect(first.readyState).toBe(WebSocket.OPEN);
      expect(second.readyState).toBe(WebSocket.OPEN);
    } finally {
      first.close();
      second.close();
    }
  });

  it('uses action segment payload as text when no text segments', () => {
    const parsed = parseSandboxWsPayload(JSON.stringify({
      content: [{ type: 'action', data: { id: 'btn-1', payload: 'pick:yes' } }],
    }));
    expect(parsed.text).toBe('pick:yes');
    expect(parsed.action).toEqual({ id: 'btn-1', payload: 'pick:yes' });
  });

  it('routes action-only websocket payload through OutboundMessageService', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    let markReceived: () => void = () => {};
    const received = new Promise<void>((resolve) => {
      markReceived = resolve;
    });
    const receive = vi.fn(async () => {
      markReceived();
      return Object.freeze({ matched: true, value: 'pong' });
    });
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const defaults = resolveSandboxEndpoint({ id: 'demo-bot', owner: 'sandbox-user' });
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults,
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    try {
      await new Promise<void>((resolve, reject) => {
        client.once('open', () => {
          client.send(JSON.stringify({
            content: [{ type: 'action', data: { id: 'btn-1', payload: 'pick:yes' } }],
          }));
          resolve();
        });
        client.once('error', reject);
      });
      await received;
    } finally {
      client.close();
    }

    expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      conversation: sandboxConversation('sandbox-user'),
      content: 'pick:yes',
      metadata: expect.objectContaining({
        action: { id: 'btn-1', payload: 'pick:yes' },
      }),
    }));
  });

  it('parses optional simulated senderId, senderName, and senderRole with backward compatibility', () => {
    const parsed = parseSandboxInboundPayload(JSON.stringify({
      text: '/admin-cmd',
      senderId: '  custom-admin  ',
      senderName: '  Alice Admin  ',
      senderRole: 'admin',
    }));
    expect(parsed.senderId).toBe('custom-admin');
    expect(parsed.senderName).toBe('Alice Admin');
    expect(parsed.senderRole).toBe('admin');

    const fallback = parseSandboxInboundPayload(JSON.stringify({
      text: 'hello',
      senderId: '   ',
      senderName: '',
      senderRole: 'invalid-role',
    }));
    expect(fallback).not.toHaveProperty('senderId');
    expect(fallback).not.toHaveProperty('senderName');
    expect(fallback).not.toHaveProperty('senderRole');
  });

  it('forwards simulated sender identity and role permissions from SandboxWsEndpoint to inbound message sink', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receivedPayloads: unknown[] = [];
    const receive = vi.fn(async (payload: unknown) => {
      receivedPayloads.push(payload);
      return Object.freeze({ matched: true, value: 'ok' });
    });
    const gateway: OutboundMessageService = { receive, send: vi.fn(async () => 'sent') };
    const defaults = resolveSandboxEndpoint({ id: 'demo-bot', owner: 'sandbox-user' });
    const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'sandbox'),
      http,
      defaults,
    }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEventGateway(gateway, undefined) });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();

    const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox`);
    try {
      await once(client, 'open');
      client.send(JSON.stringify({
        type: 'group',
        id: 'dev-room',
        text: '/kick user-2',
        senderId: 'sim-master',
        senderName: 'Master User',
        senderRole: 'master',
      }));
      client.send(JSON.stringify({
        type: 'group',
        id: 'dev-room',
        text: '/mute user-2',
        senderId: 'sim-admin',
        senderName: 'Admin User',
        senderRole: 'admin',
      }));
      client.send(JSON.stringify({
        type: 'group',
        id: 'dev-room',
        text: 'hi',
        senderId: 'sim-member',
        senderRole: 'member',
      }));
      await vi.waitFor(() => expect(receivedPayloads).toHaveLength(3));
    } finally {
      client.close();
    }

    expect(receivedPayloads[0]).toMatchObject({
      content: '/kick user-2',
      sender: {
        id: '~sim:sim-master',
        name: 'Master User',
        platform: { standing: 'owner' },
      },
    });
    expect(receivedPayloads[1]).toMatchObject({
      content: '/mute user-2',
      sender: {
        id: '~sim:sim-admin',
        name: 'Admin User',
        platform: { standing: 'admin' },
      },
    });
    expect(receivedPayloads[2]).toMatchObject({
      content: 'hi',
      sender: {
        id: '~sim:sim-member',
        name: 'sim-member',
        platform: { standing: 'member' },
      },
    });
    for (const payload of receivedPayloads) expect(payload).not.toHaveProperty('sender.roles');
  });
});

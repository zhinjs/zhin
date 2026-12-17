import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/host-http/node';
import { createEndpointHarness, createTestEndpointEventGateway, createTestEventGateway } from '../../test-utils/endpoint.js';
import { LarkEndpoint } from '../src/endpoint.js';
import { resolveLarkConfig, type LarkMessage } from '../src/protocol.js';
import type { LarkLongConnectionOptions } from '../src/long-connection.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: Array<ReturnType<typeof createHttpHost>> = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.close()));
});

function textOf(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || !('content' in payload)) return '';
  return String(payload.content);
}

function message(id: string, text: string): LarkMessage {
  return {
    message_id: id,
    create_time: '1700000000000',
    chat_id: 'oc_group1',
    chat_type: 'group',
    sender: { sender_id: { open_id: 'ou_user1' } },
    message_type: 'text',
    content: JSON.stringify({ text }),
  };
}

function encrypt(plain: string, encryptKey: string): string {
  const key = createHash('sha256').update(encryptKey).digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
}

function sign(body: string, timestamp: string, nonce: string, key: string): string {
  return createHash('sha256').update(`${timestamp}${nonce}${key}${body}`).digest('hex');
}

function jsonFetch(label: string, calls: Array<{ label: string; url: string; body?: string }>) {
  return vi.fn(async (url: string, init?: { body?: unknown }) => {
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ label, url: String(url), ...(body ? { body } : {}) });
    if (String(url).includes('/auth/') || String(url).includes('/tenant_access_token')) {
      return { ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, tenant_access_token: `tok-${label}`, expire: 7200 }) };
    }
    return { ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, data: { message_id: `sent-${label}` } }) };
  });
}

describe('lark webhook offline contracts', () => {
  const calls: Array<{ label: string; url: string; body?: string }> = [];

  async function account(
    http: ReturnType<typeof createHttpHost>,
    label: string,
    options: { readonly encryptKey?: string; readonly verificationToken: string },
  ) {
    const received: string[] = [];
    const harness = await createEndpointHarness(() => new LarkEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, `lark-http-${label}`),
      http,
      config: resolveLarkConfig({
        id: `lark-${label}`,
        appId: `cli_${label}`,
        appSecret: `secret-${label}`,
        webhookPath: `/lark/${label}`,
        verificationToken: options.verificationToken,
        ...(options.encryptKey ? { encryptKey: options.encryptKey } : {}),
        apiBaseUrl: 'https://open.feishu.test/open-apis',
      }),
      fetch: jsonFetch(label, calls),
    }), {
      name: `lark-http-${label}`,
      capabilities: ['inbound', 'outbound'],
      operations: ['recall', 'reaction'],
      gateway: createTestEventGateway({ receive: payload => { received.push(textOf(payload)); } }),
    });
    return { harness, received };
  }

  async function post(
    port: number,
    path: string,
    body: string,
    options: { readonly encryptKey?: string; readonly token?: string; readonly signature?: string } = {},
  ): Promise<Response> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = 'nonce';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.token) headers['x-lark-request-token'] = options.token;
    if (options.encryptKey) {
      headers['x-lark-request-timestamp'] = timestamp;
      headers['x-lark-request-nonce'] = nonce;
      headers['x-lark-signature'] = options.signature ?? sign(body, timestamp, nonce, options.encryptKey);
    }
    return fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers, body });
  }

  it('publishes one plaintext candidate after admission and discards it on rollback', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const kept = await account(http, 'kept', { verificationToken: 'token-kept' });
    const dropped = await account(http, 'dropped', { verificationToken: 'token-dropped' });
    try {
      await Promise.all([kept.harness.start(), dropped.harness.start()]);
      const { port } = await http.listen();
      expect(kept.harness.index.describe()[0]?.admitted).toBe(false);
      const earlyBody = JSON.stringify({ type: 'event_callback', token: 'token-kept', event: { message: message('om-early', 'too-early') } });
      const early = await post(port, '/lark/kept', earlyBody, { token: 'token-kept' });
      expect(early.status).toBe(200);
      await early.text();
      const challenge = await post(port, '/lark/kept', JSON.stringify({ type: 'url_verification', token: 'token-kept', challenge: 'c-1' }), { token: 'token-kept' });
      expect(await challenge.json()).toEqual({ challenge: 'c-1' });
      expect(kept.received).toEqual([]);
      kept.harness.open();
      await vi.waitFor(() => expect(kept.received).toEqual(['too-early']));
      expect(kept.harness.index.describe()[0]?.admitted).toBe(true);
      const duplicate = await post(port, '/lark/kept', JSON.stringify({
        type: 'event_callback', token: 'token-kept', event: { message: message('om-early', 'too-early-again') },
      }), { token: 'token-kept' });
      expect(duplicate.status).toBe(200);
      await duplicate.text();
      await new Promise(resolve => setImmediate(resolve));
      expect(kept.received).toEqual(['too-early']);

      const lost = await post(port, '/lark/dropped', JSON.stringify({
        type: 'event_callback', token: 'token-dropped', event: { message: message('om-lost', 'rolled-back') },
      }), { token: 'token-dropped' });
      expect(lost.status).toBe(200);
      await lost.text();
      await dropped.harness.stop();
      expect(dropped.received).toEqual([]);
      const gone = await post(port, '/lark/dropped', JSON.stringify({
        type: 'event_callback', token: 'token-dropped', event: { message: message('om-gone', 'after-stop') },
      }), { token: 'token-dropped' });
      expect(gone.status).toBe(404);
      await gone.text();
      expect(dropped.received).toEqual([]);
    } finally {
      await Promise.all([kept.harness.stop(), dropped.harness.stop()]);
    }
  });

  it('does not acknowledge a startup message the queue cannot keep, and replays the platform event with the message', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const names: string[] = [];
    const harness = await createEndpointHarness(() => new LarkEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, 'lark-http-queue'),
      http,
      config: resolveLarkConfig({
        id: 'lark-queue',
        appId: 'cli_queue',
        appSecret: 'secret-queue',
        webhookPath: '/lark/queue',
        verificationToken: 'token-queue',
        apiBaseUrl: 'https://open.feishu.test/open-apis',
      }),
      fetch: jsonFetch('queue', calls),
    }), {
      name: 'lark-http-queue',
      capabilities: ['inbound', 'outbound'],
      operations: ['recall', 'reaction'],
      gateway: createTestEndpointEventGateway({ async receive(event) { names.push(event.name); } }),
    });
    try {
      await harness.start();
      const epoch = harness.endpoint.inboundEpoch();
      const { port } = await http.listen();
      for (let index = 0; index < 100; index += 1) {
        const body = JSON.stringify({
          type: 'event_callback', token: 'token-queue', event: { message: message(`om-q-${index}`, `q-${index}`) },
        });
        const queued = await post(port, '/lark/queue', body, { token: 'token-queue' });
        expect(queued.status).toBe(200);
        await queued.text();
      }
      const overflow = await post(port, '/lark/queue', JSON.stringify({
        type: 'event_callback', token: 'token-queue', event: { message: message('om-q-overflow', 'overflow') },
      }), { token: 'token-queue' });
      expect(overflow.status).toBe(503);
      await overflow.text();
      harness.open();
      await vi.waitFor(() => {
        expect(names.filter(name => name === 'message.receive')).toHaveLength(100);
        expect(names.filter(name => name === 'platform.receive')).toHaveLength(100);
      });
      expect(names).not.toContain('overflow');
      expect(harness.endpoint.offerInbound(message('om-stale', 'stale'), {}, 'event', epoch)).toBe('stale');
      await new Promise(resolve => setImmediate(resolve));
      expect(names.filter(name => name === 'message.receive')).toHaveLength(100);
    } finally {
      await harness.stop();
    }
  });

  it('isolates encrypted and plaintext apps on one host, and does not replay a message that arrived while closed', async () => {
    calls.length = 0;
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const cipher = await account(http, 'cipher', { encryptKey: 'key-cipher', verificationToken: 'token-cipher' });
    const plain = await account(http, 'plain', { verificationToken: 'token-plain' });
    try {
      await Promise.all([cipher.harness.start(), plain.harness.start()]);
      cipher.harness.open();
      plain.harness.open();
      const { port } = await http.listen();

      const cipherEvent = {
        schema: '2.0',
        header: { event_type: 'im.message.receive_v1', token: 'token-cipher' },
        event: { sender: { sender_id: { open_id: 'ou_user1' } }, message: message('om-cipher', 'from-cipher') },
      };
      const cipherBody = JSON.stringify({ encrypt: encrypt(JSON.stringify(cipherEvent), 'key-cipher') });
      const onPlain = await post(port, '/lark/plain', cipherBody, { token: 'token-plain' });
      expect(onPlain.status).toBe(400);
      await onPlain.text();
      const wrongKey = await post(port, '/lark/cipher', cipherBody, { encryptKey: 'key-plain' });
      expect(wrongKey.status).toBe(403);
      await wrongKey.text();
      const foreignBody = JSON.stringify({
        encrypt: encrypt(JSON.stringify({
          ...cipherEvent,
          event: { ...cipherEvent.event, message: message('om-foreign', 'foreign-key') },
        }), 'key-plain'),
      });
      const foreignKey = await post(port, '/lark/cipher', foreignBody, { encryptKey: 'key-cipher' });
      expect(foreignKey.status).toBe(400);
      await foreignKey.text();
      const plainOnCipher = await post(port, '/lark/cipher', JSON.stringify({
        type: 'event_callback', token: 'token-plain', event: { message: message('om-crossed', 'from-plain') },
      }), { token: 'token-plain' });
      expect(plainOnCipher.status).toBe(403);
      await plainOnCipher.text();
      const missing = await post(port, '/lark/missing', JSON.stringify({
        type: 'event_callback', token: 'token-plain', event: { message: message('om-missing', 'nowhere') },
      }), { token: 'token-plain' });
      expect(missing.status).toBe(404);
      await missing.text();
      expect(cipher.received).toEqual([]);
      expect(plain.received).toEqual([]);

      const acceptedCipher = await post(port, '/lark/cipher', cipherBody, { encryptKey: 'key-cipher' });
      expect(acceptedCipher.status).toBe(200);
      await acceptedCipher.text();
      await vi.waitFor(() => expect(cipher.received).toEqual(['from-cipher']));
      expect(plain.received).toEqual([]);

      const acceptedPlain = await post(port, '/lark/plain', JSON.stringify({
        type: 'event_callback', token: 'token-plain', event: { message: message('om-cipher', 'from-plain') },
      }), { token: 'token-plain' });
      expect(acceptedPlain.status).toBe(200);
      await acceptedPlain.text();
      await vi.waitFor(() => expect(plain.received).toEqual(['from-plain']));
      expect(cipher.received).toEqual(['from-cipher']);

      const reply = cipher.harness.send({
        conversation: { endpoint: { adapter: 'lark', id: cipher.harness.canonicalId }, kind: 'group', id: 'oc_group1' },
        payload: 'reply-cipher',
      });
      await expect(reply).resolves.toBe('sent-cipher');
      const messageCalls = calls.filter(call => call.url.includes('/im/v1/messages'));
      expect(messageCalls).toEqual([expect.objectContaining({ label: 'cipher', body: expect.stringContaining('reply-cipher') })]);
      expect(messageCalls.some(call => call.label === 'plain')).toBe(false);

      await plain.harness.close();
      const whileClosed = await post(port, '/lark/plain', JSON.stringify({
        type: 'event_callback', token: 'token-plain', event: { message: message('om-closed', 'while-closed') },
      }), { token: 'token-plain' });
      expect(whileClosed.status).toBe(200);
      await whileClosed.text();
      plain.harness.open();
      await new Promise(resolve => setImmediate(resolve));
      expect(plain.received).toEqual(['from-plain']);

      await cipher.harness.stop();
      const afterStop = await post(port, '/lark/cipher', cipherBody, { encryptKey: 'key-cipher' });
      expect(afterStop.status).toBe(404);
      await afterStop.text();
      const stillPlain = await post(port, '/lark/plain', JSON.stringify({
        type: 'event_callback', token: 'token-plain', event: { message: message('om-lives', 'plain-lives') },
      }), { token: 'token-plain' });
      expect(stillPlain.status).toBe(200);
      await stillPlain.text();
      await vi.waitFor(() => expect(plain.received).toEqual(['from-plain', 'plain-lives']));
      expect(cipher.received).toEqual(['from-cipher']);
    } finally {
      await Promise.all([cipher.harness.stop(), plain.harness.stop()]);
    }
  });
});

describe('lark long-connection offline contracts', () => {
  const calls: Array<{ label: string; url: string; body?: string }> = [];

  async function account(label: string) {
    const received: string[] = [];
    const sessions: Array<{ options: LarkLongConnectionOptions; close: ReturnType<typeof vi.fn> }> = [];
    const harness = await createEndpointHarness(() => new LarkEndpoint({
      id: capabilityId(rootPluginId(), adapterFeature, `lark-ws-${label}`),
      config: resolveLarkConfig({
        id: `lark-${label}`,
        appId: `cli_${label}`,
        appSecret: `secret-${label}`,
        mode: 'websocket',
      }),
      fetch: jsonFetch(label, calls),
      longConnectionFactory: (options) => {
        const close = vi.fn();
        sessions.push({ options, close });
        return { connect: async () => {}, close };
      },
    }), {
      name: `lark-ws-${label}`,
      capabilities: ['inbound', 'outbound'],
      operations: ['recall', 'reaction'],
      gateway: createTestEventGateway({ receive: payload => { received.push(textOf(payload)); } }),
    });
    return { harness, received, sessions };
  }

  it('separates an open long connection from generation admission and drops a rolled-back candidate', async () => {
    const kept = await account('kept');
    const dropped = await account('dropped');
    try {
      await Promise.all([kept.harness.start(), dropped.harness.start()]);
      expect(kept.harness.index.describe()[0]).toMatchObject({ admitted: false, transportState: 'open' });
      kept.sessions[0]!.options.receive(message('om-early', 'too-early'));
      expect(kept.received).toEqual([]);
      kept.harness.open();
      await vi.waitFor(() => expect(kept.received).toEqual(['too-early']));
      kept.sessions[0]!.options.receive(message('om-early', 'too-early-again'));
      await new Promise(resolve => setImmediate(resolve));
      expect(kept.received).toEqual(['too-early']);

      dropped.sessions[0]!.options.receive(message('om-lost', 'rolled-back'));
      await dropped.harness.stop();
      expect(dropped.received).toEqual([]);
      expect(dropped.sessions[0]!.close).toHaveBeenCalled();
      dropped.sessions[0]!.options.receive(message('om-late', 'after-stop'));
      expect(dropped.received).toEqual([]);
      expect(dropped.harness.index.describe()[0]).toMatchObject({ admitted: false, transportState: 'stopped' });
    } finally {
      await Promise.all([kept.harness.stop(), dropped.harness.stop()]);
    }
  });

  it('keeps two long connections from crossing inbound messages or replies', async () => {
    calls.length = 0;
    const left = await account('left');
    const right = await account('right');
    try {
      await Promise.all([left.harness.start(), right.harness.start()]);
      left.harness.open();
      right.harness.open();
      left.sessions[0]!.options.receive(message('om-shared', 'from-left'));
      await vi.waitFor(() => expect(left.received).toEqual(['from-left']));
      expect(right.received).toEqual([]);
      right.sessions[0]!.options.receive(message('om-shared', 'from-right'));
      await vi.waitFor(() => expect(right.received).toEqual(['from-right']));
      expect(left.received).toEqual(['from-left']);

      const reply = left.harness.send({
        conversation: { endpoint: { adapter: 'lark', id: left.harness.canonicalId }, kind: 'group', id: 'oc_group1' },
        payload: 'reply-left',
      });
      await expect(reply).resolves.toBe('sent-left');
      const messageCalls = calls.filter(call => call.url.includes('/im/v1/messages'));
      expect(messageCalls).toEqual([expect.objectContaining({ label: 'left', body: expect.stringContaining('reply-left') })]);
      expect(messageCalls.some(call => call.label === 'right')).toBe(false);
    } finally {
      await Promise.all([left.harness.stop(), right.harness.stop()]);
    }
  });
});

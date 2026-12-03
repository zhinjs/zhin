import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/host-http/node';
import { slackFixture } from './fixture.js';
import { resolveSlackConfig, type SlackMessageEvent } from '../src/protocol.js';
import type { SlackSocketLike } from '../src/endpoint.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: Array<ReturnType<typeof createHttpHost>> = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.close()));
});

function textOf(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || !('content' in payload)) return '';
  return String(payload.content);
}

function sign(body: string, secret: string): { timestamp: string; signature: string } {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`;
  return { timestamp, signature };
}

function eventBody(text: string, ts: string): string {
  return JSON.stringify({
    type: 'event_callback',
    event: {
      type: 'message',
      ts,
      channel: 'C001',
      user: 'U001',
      text,
      channel_type: 'channel',
    } satisfies SlackMessageEvent,
  });
}

function interactionBody(actionId: string): string {
  const payload = JSON.stringify({
    type: 'block_actions',
    user: { id: 'U001' },
    channel: { id: 'C009' },
    actions: [{
      type: 'button',
      action_id: actionId,
      block_id: 'row',
      text: { type: 'plain_text', text: actionId },
      action_ts: '1700000003.000000',
    }],
  });
  return `payload=${encodeURIComponent(payload)}`;
}

async function post(port: number, path: string, body: string, secret: string, contentType = 'application/json'): Promise<Response> {
  const signed = sign(body, secret);
  return fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'X-Slack-Request-Timestamp': signed.timestamp,
      'X-Slack-Signature': signed.signature,
    },
    body,
  });
}

describe('slack HTTP offline contracts', () => {
  async function account(http: ReturnType<typeof createHttpHost>, label: string) {
    const received: string[] = [];
    const postMessage = vi.fn(async () => ({ ts: '1700000009.000100' }));
    const harness = await slackFixture({
      id: capabilityId(rootPluginId(), adapterFeature, `slack-http-${label}`),
      http,
      config: resolveSlackConfig({
        id: `slack-${label}`,
        token: `xoxb-${label}`,
        signingSecret: `secret-${label}`,
        socketMode: false,
        webhookPath: `/slack/${label}`,
      }),
    }, () => ({
      auth: { test: async () => ({ user_id: `U_${label}` }) },
      chat: { postMessage, update: async () => ({}), delete: async () => ({}) },
    }), { receive: payload => { received.push(textOf(payload)); } }, undefined, `slack-http-${label}`);
    return { harness, received, postMessage };
  }

  it('keeps transport admission apart from generation admission and publishes one candidate event', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const left = await account(http, 'candidate');
    try {
      await left.harness.start();
      const { port } = await http.listen();
      expect(left.harness.index.describe()[0]).toMatchObject({ admitted: false, transportState: 'open' });
      expect(left.harness.transportState).toBe('open');
      const early = await post(port, '/slack/candidate', eventBody('too-early', '1700000000.000010'), 'secret-candidate');
      expect(early.status).toBe(200);
      await early.text();
      expect(left.received).toEqual([]);
      left.harness.open();
      expect(left.harness.index.describe()[0]?.admitted).toBe(true);
      await vi.waitFor(() => expect(left.received).toEqual(['too-early']));
      const duplicate = await post(port, '/slack/candidate', eventBody('too-early-again', '1700000000.000010'), 'secret-candidate');
      expect(duplicate.status).toBe(200);
      await duplicate.text();
      await new Promise(resolve => setImmediate(resolve));
      expect(left.received).toEqual(['too-early']);
    } finally {
      await left.harness.stop();
    }
  });

  it('discards a candidate HTTP event when the generation rolls back before admission', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const left = await account(http, 'rollback');
    try {
      await left.harness.start();
      const { port } = await http.listen();
      const early = await post(port, '/slack/rollback', eventBody('lost', '1700000000.000011'), 'secret-rollback');
      expect(early.status).toBe(200);
      await early.text();
      await left.harness.stop();
      expect(left.received).toEqual([]);
      expect(left.harness.index.describe()[0]).toMatchObject({ admitted: false, transportState: 'stopped' });
      const gone = await post(port, '/slack/rollback', eventBody('after-stop', '1700000000.000012'), 'secret-rollback');
      expect(gone.status).toBe(404);
      await gone.text();
      expect(left.received).toEqual([]);
    } finally {
      await left.harness.stop();
    }
  });

  it('isolates two HTTP apps by path and signing secret, and drops events that arrive while closed', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const left = await account(http, 'left');
    const right = await account(http, 'right');
    try {
      await Promise.all([left.harness.start(), right.harness.start()]);
      left.harness.open();
      right.harness.open();
      const { port } = await http.listen();

      const wrongSecret = await post(port, '/slack/left', eventBody('from-right-secret', '1700000000.000201'), 'secret-right');
      expect(wrongSecret.status).toBe(401);
      await wrongSecret.text();
      const wrongPath = await post(port, '/slack/right', eventBody('from-left-secret', '1700000000.000202'), 'secret-left');
      expect(wrongPath.status).toBe(401);
      await wrongPath.text();
      const missing = await post(port, '/slack/missing', eventBody('nowhere', '1700000000.000203'), 'secret-left');
      expect(missing.status).toBe(404);
      await missing.text();
      expect(left.received).toEqual([]);
      expect(right.received).toEqual([]);

      const leftEvent = await post(port, '/slack/left', eventBody('from-left', '1700000000.000210'), 'secret-left');
      expect(leftEvent.status).toBe(200);
      await leftEvent.text();
      await vi.waitFor(() => expect(left.received).toEqual(['from-left']));
      expect(right.received).toEqual([]);

      const rightInteraction = await post(
        port,
        '/slack/right',
        interactionBody('ping'),
        'secret-right',
        'application/x-www-form-urlencoded',
      );
      expect(rightInteraction.status).toBe(200);
      await rightInteraction.text();
      await vi.waitFor(() => expect(right.received).toEqual(['[action: ping ping]']));
      expect(left.received).toEqual(['from-left']);

      const sameTs = await post(port, '/slack/right', eventBody('same-ts-on-right', '1700000000.000210'), 'secret-right');
      expect(sameTs.status).toBe(200);
      await sameTs.text();
      await vi.waitFor(() => expect(right.received).toEqual(['[action: ping ping]', 'same-ts-on-right']));
      expect(left.received).toEqual(['from-left']);

      const reply = left.harness.send({
        conversation: { endpoint: { adapter: 'slack', id: left.harness.canonicalId }, kind: 'group', id: 'C001' },
        payload: 'reply-left',
      });
      await expect(reply).resolves.toBe('C001:1700000009.000100');
      expect(JSON.stringify(left.postMessage.mock.calls)).toContain('reply-left');
      expect(right.postMessage).not.toHaveBeenCalled();

      await left.harness.close();
      const whileClosed = await post(port, '/slack/left', eventBody('while-closed', '1700000000.000220'), 'secret-left');
      expect(whileClosed.status).toBe(200);
      await whileClosed.text();
      left.harness.open();
      await new Promise(resolve => setImmediate(resolve));
      expect(left.received).toEqual(['from-left']);

      await left.harness.stop();
      const afterStop = await post(port, '/slack/left', eventBody('after-stop', '1700000000.000230'), 'secret-left');
      expect(afterStop.status).toBe(404);
      await afterStop.text();
      const stillRight = await post(port, '/slack/right', eventBody('right-lives', '1700000000.000240'), 'secret-right');
      expect(stillRight.status).toBe(200);
      await stillRight.text();
      await vi.waitFor(() => expect(right.received).toContain('right-lives'));
      expect(left.received).toEqual(['from-left']);
    } finally {
      await Promise.all([left.harness.stop(), right.harness.stop()]);
    }
  });
});

describe('slack Socket Mode offline contracts', () => {
  function socket() {
    const handlers = new Map<string, Array<(args: { ack: () => Promise<void>; body: unknown }) => void | Promise<void>>>();
    const acks: Array<ReturnType<typeof vi.fn>> = [];
    return {
      on(event: string, handler: (args: { ack: () => Promise<void>; body: unknown }) => void | Promise<void>) {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      },
      async start() {},
      async disconnect() {},
      acks,
      async emit(event: string, body: unknown) {
        const ack = vi.fn(async () => undefined);
        acks.push(ack);
        for (const handler of handlers.get(event) ?? []) await handler({ ack, body });
      },
    };
  }

  async function account(label: string) {
    const received: string[] = [];
    const postMessage = vi.fn(async () => ({ ts: '1700000009.000100' }));
    const transport = socket();
    const harness = await slackFixture({
      id: capabilityId(rootPluginId(), adapterFeature, `slack-socket-${label}`),
      config: resolveSlackConfig({
        id: `slack-${label}`,
        token: `xoxb-${label}`,
        appToken: 'xapp-synthetic',
        socketMode: true,
      }),
      createSocket: () => transport as unknown as SlackSocketLike,
    }, () => ({
      auth: { test: async () => ({ user_id: `U_${label}` }) },
      chat: { postMessage, update: async () => ({}), delete: async () => ({}) },
    }), { receive: payload => { received.push(textOf(payload)); } }, undefined, `slack-socket-${label}`);
    return { harness, received, postMessage, transport };
  }

  function callback(text: string, ts: string) {
    return {
      type: 'event_callback',
      event: { type: 'message', ts, channel: 'C001', user: 'U001', text, channel_type: 'channel' },
    };
  }

  it('publishes a candidate socket event once after admission and discards it on rollback', async () => {
    const kept = await account('kept');
    const dropped = await account('dropped');
    try {
      await Promise.all([kept.harness.start(), dropped.harness.start()]);
      expect(kept.harness.index.describe()[0]).toMatchObject({ admitted: false, transportState: 'open' });
      expect(kept.harness.transportState).toBe('open');
      await kept.transport.emit('slack_event', callback('buffered', '1700000000.000301'));
      await vi.waitFor(() => expect(kept.transport.acks[0]).toHaveBeenCalled());
      expect(kept.received).toEqual([]);
      kept.harness.open();
      await vi.waitFor(() => expect(kept.received).toEqual(['buffered']));
      await kept.transport.emit('slack_event', callback('buffered-again', '1700000000.000301'));
      await new Promise(resolve => setImmediate(resolve));
      expect(kept.received).toEqual(['buffered']);

      await dropped.transport.emit('slack_event', callback('rolled-back', '1700000000.000302'));
      await vi.waitFor(() => expect(dropped.transport.acks[0]).toHaveBeenCalled());
      await new Promise(resolve => setImmediate(resolve));
      await dropped.harness.stop();
      expect(dropped.received).toEqual([]);
      await dropped.transport.emit('slack_event', callback('after-stop', '1700000000.000303'));
      await new Promise(resolve => setImmediate(resolve));
      expect(dropped.transport.acks.filter(ack => ack.mock.calls.length > 0)).toHaveLength(1);
      expect(dropped.received).toEqual([]);
    } finally {
      await Promise.all([kept.harness.stop(), dropped.harness.stop()]);
    }
  });

  it('keeps two socket accounts from crossing inbound messages or replies', async () => {
    const left = await account('left');
    const right = await account('right');
    try {
      await Promise.all([left.harness.start(), right.harness.start()]);
      left.harness.open();
      right.harness.open();
      await left.transport.emit('slack_event', callback('from-left', '1700000000.000401'));
      await vi.waitFor(() => expect(left.received).toEqual(['from-left']));
      expect(right.received).toEqual([]);
      await right.transport.emit('interactive', {
        type: 'block_actions',
        user: { id: 'U001' },
        channel: { id: 'C009' },
        actions: [{ type: 'button', action_id: 'pong', text: { type: 'plain_text', text: 'pong' }, action_ts: '1700000004.000000' }],
      });
      await vi.waitFor(() => expect(right.received).toEqual(['[action: pong pong]']));
      expect(left.received).toEqual(['from-left']);

      const reply = left.harness.send({
        conversation: { endpoint: { adapter: 'slack', id: left.harness.canonicalId }, kind: 'group', id: 'C001' },
        payload: 'reply-left',
      });
      await expect(reply).resolves.toBe('C001:1700000009.000100');
      expect(JSON.stringify(left.postMessage.mock.calls)).toContain('reply-left');
      expect(right.postMessage).not.toHaveBeenCalled();
    } finally {
      await Promise.all([left.harness.stop(), right.harness.stop()]);
    }
  });
});

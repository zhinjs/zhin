import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createHttpHost } from '@zhin.js/http/node';
import type { EndpointEvent } from 'zhin.js/adapter';
import { endpointRuntimeOf } from '../../../../packages/im/adapter/src/endpoint-specification.js';
import type { ConversationRef } from '@zhin.js/im-contract';
import { createEndpointHarness, createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { SandboxWsEndpoint } from '../src/endpoint.js';
import { SandboxClient, type SandboxClientConnection } from '../src/client.js';
import { resolveSandboxEndpoint } from '../src/protocol.js';
import { sandboxOperations } from './sandbox-operations.js';

// The ready frame is gated on a host `docker info` probe; keep this transport suite independent of the runner's Docker.
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile: (_file: string, _args: readonly string[], _options: object,
    callback: (error: Error | null, stdout: string) => void) => queueMicrotask(() => callback(null, 'synthetic-version')),
}));

type Frame = Record<string, unknown>;
type Scene = { type: 'private' | 'group' | 'channel'; id: string };
const endpointKey = String(capabilityId(rootPluginId(), featureId('zhin.adapter'), 'sandbox'));
const hosts: ReturnType<typeof createHttpHost>[] = [];
const clients: WebSocket[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.terminate();
  await Promise.all(hosts.splice(0).map(host => host.close()));
});

function conversation(scene: Scene): ConversationRef {
  return { endpoint: { id: endpointKey, adapter: 'sandbox' }, kind: scene.type, id: scene.id };
}

async function fixture() {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  hosts.push(http);
  const receive = vi.fn(async (_input: unknown) => Object.freeze({ matched: true }));
  const events = vi.fn(async (event: EndpointEvent) => event.name === 'message.receive' ? receive(event.payload) : undefined);
  const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'sandbox'),
    http, defaults: resolveSandboxEndpoint({ id: 'shared-bot', owner: 'shared-owner' }),
  }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEndpointEventGateway({ receive: events }) });
  await endpoint.start();
  endpoint.open();
  const { port } = await http.listen();
  const connect = async (token?: string) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}/sandbox${token ? `?token=${token}` : ''}`);
    clients.push(client);
    const frames: Frame[] = [];
    client.on('message', data => frames.push(JSON.parse(String(data)) as Frame));
    await new Promise<void>((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    await vi.waitFor(() => expect(frames.some(frame => frame.type === 'ready')).toBe(true));
    return {
      client, frames,
      ready: frames.find(frame => frame.type === 'ready')!,
      async subscribe(scene: Scene, retain?: boolean) {
        const start = frames.length;
        client.send(JSON.stringify({ op: 'subscribe', conversation: scene, ...(retain ? { retain } : {}) }));
        await vi.waitFor(() => expect(frames.slice(start).some(frame => frame.type === 'subscribed')).toBe(true));
      },
    };
  };
  return { endpoint, receive, events, connect };
}

describe('Sandbox scoped multi-connection transport', () => {
  it('attributes a message id to the connection that used it first', async () => {
    const { endpoint, receive, connect } = await fixture();
    const first = await connect(), second = await connect();
    const scene: Scene = { type: 'group', id: 'shared-id-room' };
    for (const [index, { client }] of [first, second].entries()) {
      client.send(JSON.stringify({ ...scene, messageId: 'same-id', senderId: 'alice', content: [{ type: 'text', data: { text: 'hi' } }], timestamp: 1 }));
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(index + 1));
    }
    const adapter = endpoint.endpoint as SandboxWsEndpoint;
    expect(adapter.authorOfMessage(String(first.ready.connectionId), 'same-id')).toBe('~sim:alice');
    expect(adapter.authorOfMessage(String(second.ready.connectionId), 'same-id')).toBeUndefined();
  });

  it('streams one versioned Markdown message to every subscriber without another agent input', async () => {
    const { endpoint, receive, connect } = await fixture();
    const first = await connect(), second = await connect(), other = await connect();
    const scene: Scene = { type: 'group', id: 'stream-room' };
    await first.subscribe(scene); await second.subscribe(scene); await other.subscribe({ type: 'private', id: scene.id });
    const transport = endpointRuntimeOf(endpoint.endpoint).streaming!;
    const stream = transport.open({ conversation: conversation(scene), format: 'markdown' })!;
    const initial = await stream.write('## Result');
    const final = await stream.finish('## Result\n\nComplete.');
    expect(initial).toMatchObject({ status: 'sent', acceptedText: '## Result' });
    expect(final).toMatchObject({ status: 'sent', messageId: initial.messageId, acceptedText: '## Result\n\nComplete.' });
    await vi.waitFor(() => {
      expect(first.frames.filter(frame => frame.messageId === initial.messageId)).toHaveLength(2);
      expect(second.frames.filter(frame => frame.messageId === initial.messageId)).toHaveLength(2);
    });
    const frames = first.frames.filter(frame => frame.messageId === initial.messageId);
    expect(frames.map(frame => frame.revision)).toEqual([1, 2]);
    expect(frames.map(frame => frame.streaming)).toEqual([true, false]);
    expect(frames[1]).toMatchObject({ conversation: scene, content: [{ type: 'markdown', data: { content: '## Result\n\nComplete.' } }] });
    expect(second.frames.filter(frame => frame.messageId === initial.messageId)).toEqual(frames);
    await other.subscribe({ type: 'private', id: scene.id });
    expect(other.frames.some(frame => frame.messageId === initial.messageId)).toBe(false);
    expect(receive).not.toHaveBeenCalled();
    await stream.finish('## Result\n\nComplete.');
    expect(first.frames.filter(frame => frame.messageId === initial.messageId)).toHaveLength(2);
  });

  it('does not claim offline stream delivery or send a hidden completion after cancellation', async () => {
    const { endpoint } = await fixture();
    const transport = endpointRuntimeOf(endpoint.endpoint).streaming!;
    const request = { conversation: conversation({ type: 'private', id: 'shared-owner' }), format: 'text' as const };
    const offline = transport.open(request)!;
    await expect(offline.write('no reader')).rejects.toMatchObject({ disposition: 'not_sent' });
    const cancelled = transport.open(request)!;
    cancelled.cancel();
    await expect(cancelled.finish('must not send')).rejects.toMatchObject({ disposition: 'not_sent' });
    expect(transport.open({ ...request, conversation: { ...request.conversation, threadId: 'unsupported-topic' } })).toBeUndefined();
  });

  it('shares a scene without replacing clients or duplicating core input, and isolates other scene kinds', async () => {
    const { endpoint, receive, connect } = await fixture();
    const first = await connect(), second = await connect(), other = await connect();
    expect(first.client.readyState).toBe(WebSocket.OPEN);
    expect(first.ready.endpoint).toBe('shared-bot');
    expect(second.ready.endpoint).toBe('shared-bot');
    expect(first.ready.connectionId).not.toBe(second.ready.connectionId);
    expect(first.ready.protocol).toBe('scoped-conversations-v1');
    const scene: Scene = { type: 'group', id: 'same-id' };
    await first.subscribe(scene);
    await second.subscribe(scene);
    await other.subscribe({ type: 'private', id: scene.id });
    first.client.send(JSON.stringify({ ...scene, messageId: 'client-message', content: 'hello' }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(second.frames.some(frame => frame.direction === 'inbound')).toBe(true));
    const echo = first.frames.find(frame => frame.direction === 'inbound')!;
    expect(echo).toMatchObject({ ...scene, senderId: '~sim:shared-owner', displaySenderId: 'shared-owner', simulated: true, messageId: 'client-message', content: [{ type: 'text', data: { text: 'hello' } }] });
    expect(second.frames.find(frame => frame.direction === 'inbound')).toEqual(echo);
    expect(receive.mock.calls[0]![0]).toMatchObject({ endpointId: 'shared-bot', sender: { id: '~sim:shared-owner' }, message: { id: echo.messageId } });
    const receipt = await endpoint.send({ conversation: conversation(scene), payload: 'reply' });
    await vi.waitFor(() => expect(second.frames.some(frame => frame.messageId === receipt)).toBe(true));
    expect(first.frames.find(frame => frame.messageId === receipt)).toEqual(second.frames.find(frame => frame.messageId === receipt));
    await other.subscribe({ type: 'private', id: scene.id });
    expect(other.frames.some(frame => frame.messageId === receipt || frame.direction === 'inbound')).toBe(false);
    expect(receive).toHaveBeenCalledTimes(1);
    // A changed subscription replaces the old scene, including when IDs coincide.
    await first.subscribe({ type: 'private', id: scene.id });
    const nextReceipt = await endpoint.send({ conversation: conversation(scene), payload: 'remaining subscriber' });
    await vi.waitFor(() => expect(second.frames.some(frame => frame.messageId === nextReceipt)).toBe(true));
    await first.subscribe({ type: 'private', id: scene.id });
    expect(first.frames.some(frame => frame.messageId === nextReceipt)).toBe(false);
  });

  it('#1250 b114: a retaining page keeps receiving a reply in progress after it switched to another scene', async () => {
    const { endpoint, connect } = await fixture();
    const page = await connect(), plain = await connect();
    const first: Scene = { type: 'group', id: 'room-a' }, second: Scene = { type: 'private', id: 'room-b' };
    await page.subscribe(first, true); await plain.subscribe(first);
    const transport = endpointRuntimeOf(endpoint.endpoint).streaming!;
    const stream = transport.open({ conversation: conversation(first), format: 'markdown' })!;
    const opened = await stream.write('part one');
    // Switch scenes mid-reply, as the page does when the person opens another session.
    await page.subscribe(second, true); await plain.subscribe(second);
    const done = await stream.finish('part one, part two');
    expect(done).toMatchObject({ status: 'sent', messageId: opened.messageId });
    await vi.waitFor(() => expect(page.frames.filter(frame => frame.messageId === opened.messageId).at(-1)).toMatchObject({
      conversation: first, revision: 2, streaming: false, content: [{ type: 'markdown', data: { content: 'part one, part two' } }] }));
    // A plain subscription still replaces its scene (older pages keep their exact behaviour).
    expect(plain.frames.filter(frame => frame.messageId === opened.messageId)).toHaveLength(1);
    // The current scene still reaches the page too, and switching back keeps both scenes live.
    const current = await endpoint.send({ conversation: conversation(second), payload: 'current scene' });
    await vi.waitFor(() => expect(page.frames.some(frame => frame.messageId === current)).toBe(true));
    await page.subscribe(first, true);
    const back = await endpoint.send({ conversation: conversation(second), payload: 'background again' });
    await vi.waitFor(() => expect(page.frames.some(frame => frame.messageId === back)).toBe(true));
  });

  it('#1250 b114 M1: a retaining page never receives a scene it did not subscribe to, the shared initial scene included', async () => {
    const { endpoint, connect } = await fixture();
    const a = await connect(), b = await connect();
    const initial: Scene = { type: 'private', id: 'shared-owner' };
    const roomB: Scene = { type: 'group', id: 'room-b' }, roomC: Scene = { type: 'group', id: 'room-c' };
    await a.subscribe(initial, true);
    // B never opened the account's initial private scene: it only switched between its own rooms.
    await b.subscribe(roomB, true); await b.subscribe(roomC, true);
    const toA = await endpoint.send({ conversation: conversation(initial), payload: 'reply for A' });
    await vi.waitFor(() => expect(a.frames.some(frame => frame.messageId === toA)).toBe(true));
    // B still gets the room it explicitly subscribed to before (retained) and its current one.
    const retained = await endpoint.send({ conversation: conversation(roomB), payload: 'room b' });
    await vi.waitFor(() => expect(b.frames.some(frame => frame.messageId === retained)).toBe(true));
    expect(b.frames.some(frame => frame.messageId === toA)).toBe(false);
  });

  it('#1250 b114 L5: a scene reached only by sending into it is not retained, and a subscribe without retain closes it', async () => {
    const { endpoint, connect } = await fixture();
    const page = await connect();
    const first: Scene = { type: 'group', id: 'r1' }, second: Scene = { type: 'group', id: 'r2' }, typed: Scene = { type: 'group', id: 'typed' };
    await page.subscribe(first, true);
    // A message into a scene the page never subscribed to moves the socket there implicitly.
    page.client.send(JSON.stringify({ type: 'group', id: 'typed', content: 'hi', senderId: 'u', messageId: 'm-typed' }));
    await vi.waitFor(() => expect(page.frames.some(frame => frame.messageId === 'm-typed')).toBe(true));
    await page.subscribe(second, true);
    // No socket holds the implicit scene any more: the delivery fails instead of reaching the page.
    await expect(endpoint.send({ conversation: conversation(typed), payload: 'not retained' })).rejects.toThrow(/no live connection/u);
    const kept = await endpoint.send({ conversation: conversation(first), payload: 'retained' });
    await vi.waitFor(() => expect(page.frames.some(frame => frame.messageId === kept)).toBe(true));
    // A plain subscribe turns retention off: earlier scenes stop arriving.
    await page.subscribe(second);
    await expect(endpoint.send({ conversation: conversation(first), payload: 'after plain subscribe' })).rejects.toThrow(/no live connection/u);
    const current = await endpoint.send({ conversation: conversation(second), payload: 'current' });
    await vi.waitFor(() => expect(page.frames.some(frame => frame.messageId === current)).toBe(true));
  });

  it('treats typed [@bot] in a group as a mention of the bot (#1250)', async () => {
    const { receive, connect } = await fixture();
    const first = await connect();
    const scene: Scene = { type: 'group', id: 'mention-room' };
    await first.subscribe(scene);
    first.client.send(JSON.stringify({ ...scene, content: '[@shared-bot] 你好' }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    expect(receive.mock.calls[0]![0]).toMatchObject({
      mentioned: true,
      content: '你好',
      segments: [{ type: 'mention', data: { target: 'shared-bot' } }, { type: 'text', data: { text: ' 你好' } }],
    });
    first.client.send(JSON.stringify({ ...scene, content: '[@someone-else] 你好' }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
    expect((receive.mock.calls[1]![0] as { mentioned?: boolean }).mentioned).toBeUndefined();
  });

  it('lets legacy inputs select their scene and generates one shared ID when absent', async () => {
    const { endpoint, receive, connect } = await fixture();
    const first = await connect(), second = await connect();
    await second.subscribe({ type: 'channel', id: 'legacy-room' });
    first.client.send(JSON.stringify({ type: 'guild', id: 'legacy-room', content: 'legacy input' }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(second.frames.some(frame => frame.direction === 'inbound')).toBe(true));
    const echo = second.frames.find(frame => frame.direction === 'inbound')!;
    expect(echo).toMatchObject({ type: 'channel', id: 'legacy-room', senderId: '~sim:shared-owner', displaySenderId: 'shared-owner' });
    expect(echo.messageId).toEqual(expect.any(String));
    expect(receive.mock.calls[0]![0]).toMatchObject({ message: { id: echo.messageId }, conversation: conversation({ type: 'channel', id: 'legacy-room' }) });
    expect(first.frames.some(frame => frame.direction === 'inbound')).toBe(false);
    const receipt = await endpoint.send({ conversation: conversation({ type: 'channel', id: 'legacy-room' }), payload: 'channel reply' });
    await vi.waitFor(() => expect(first.frames.some(frame => frame.messageId === receipt)).toBe(true));
    await vi.waitFor(() => expect(second.frames.some(frame => frame.messageId === receipt)).toBe(true));
    // Default subscriptions keep old clients able to receive private owner messages before input.
    const third = await connect();
    const privateReceipt = await endpoint.send({ conversation: conversation({ type: 'private', id: 'shared-owner' }), payload: 'private reply' });
    await vi.waitFor(() => expect(third.frames.some(frame => frame.messageId === privateReceipt)).toBe(true));
  });

  // Who may open the socket at all is the Host's RBAC gate (`/sandbox` → endpoint.operate, http-host tests).
  it('rejects malformed control frames without changing subscriptions or admitting model input', async () => {
    const { endpoint, receive, events, connect } = await fixture();
    const full = await connect();
    await full.subscribe({ type: 'private', id: 'shared-owner' });
    const invalid = [
      { op: 'subscribe' }, { op: 'subscribe', conversation: null },
      { op: 'subscribe', conversation: { type: 'direct', id: 'room' } },
      { op: 'subscribe', conversation: { type: 'group', id: ' ' } },
      { op: 'subscribe', conversation: { type: 'group', id: 1 } },
      { op: 'not-a-chat-operation' },
    ];
    for (const frame of invalid) full.client.send(JSON.stringify(frame));
    await vi.waitFor(() => expect(full.frames.filter(frame => frame.type === 'error')).toHaveLength(invalid.length));
    const receipt = await endpoint.send({ conversation: conversation({ type: 'private', id: 'shared-owner' }), payload: 'still subscribed' });
    await vi.waitFor(() => expect(full.frames.some(frame => frame.messageId === receipt)).toBe(true));
    expect(receive).not.toHaveBeenCalled();
    expect(events.mock.calls.filter(([event]) => event.name === 'platform.receive'
      && (event.payload as { name: string }).name === 'message')).toHaveLength(0);
    await expect(endpoint.send({ conversation: conversation({ type: 'group', id: 'room' }), payload: 'unsubscribed' }))
      .rejects.toThrow(expect.objectContaining({ disposition: 'not_sent' }));
    const fullClosed = new Promise<void>(resolve => full.client.once('close', () => resolve()));
    full.client.close();
    await fullClosed;
    await vi.waitFor(() => expect(endpoint.endpoint.connections()).toHaveLength(0));
    await expect(endpoint.send({ conversation: conversation({ type: 'private', id: 'shared-owner' }), payload: 'nobody listens' }))
      .rejects.toThrow(expect.objectContaining({ disposition: 'not_sent' }));
  });

  it('continues delivering after one socket fails and never confirms delivery if all subscribers fail', async () => {
    const { endpoint, receive, connect } = await fixture();
    const first = await connect(), second = await connect();
    const scene: Scene = { type: 'group', id: 'room' };
    await first.subscribe(scene);
    await second.subscribe(scene);
    const failed = endpoint.endpoint.connectionById(String(first.ready.connectionId))!;
    const working = endpoint.endpoint.connectionById(String(second.ready.connectionId))!;
    vi.spyOn(failed.socket, 'send').mockImplementation(() => { throw new Error('synthetic socket failure'); });
    const receipt = await endpoint.send({ conversation: conversation(scene), payload: 'delivered once' });
    await vi.waitFor(() => expect(second.frames.some(frame => frame.messageId === receipt)).toBe(true));
    vi.spyOn(working.socket, 'send').mockImplementation(() => { throw new Error('synthetic socket failure'); });
    await expect(endpoint.send({ conversation: conversation(scene), payload: 'not delivered' }))
      .rejects.toThrow(expect.objectContaining({ disposition: 'unknown' }));
    first.client.send(JSON.stringify({ ...scene, content: 'echo failure must not block input' }));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
  });

  it('stamps edits with their canonical scene while preserving their legacy wire type', async () => {
    const { endpoint, connect } = await fixture();
    const group = await connect(), direct = await connect();
    const scene: Scene = { type: 'group', id: 'same-id' };
    await group.subscribe(scene);
    await direct.subscribe({ type: 'private', id: scene.id });
    const receipt = await endpoint.send({ conversation: conversation(scene), payload: {
      type: 'edit', id: scene.id, content: 'updated', messageId: 'edited-message',
      conversation: { type: 'private', id: 'wrong-envelope-scene' },
    } });
    await vi.waitFor(() => expect(group.frames.some(frame => frame.messageId === receipt)).toBe(true));
    expect(group.frames.find(frame => frame.messageId === receipt)).toMatchObject({ type: 'edit', conversation: scene });
    await direct.subscribe({ type: 'private', id: scene.id });
    expect(direct.frames.some(frame => frame.messageId === receipt)).toBe(false);
  });

  it('routes native envelopes by the canonical request even when all legacy address fields conflict', async () => {
    const { endpoint, connect } = await fixture();
    const group = await connect(), direct = await connect();
    const scene: Scene = { type: 'group', id: 'request-room' };
    const envelopeScene: Scene = { type: 'private', id: 'envelope-room' };
    await group.subscribe(scene);
    await direct.subscribe(envelopeScene);
    const receipt = await endpoint.send({ conversation: conversation(scene), payload: {
      ...envelopeScene, conversation: envelopeScene, content: 'canonical request wins', messageId: 'native-message',
    } });
    await vi.waitFor(() => expect(group.frames.some(frame => frame.messageId === receipt)).toBe(true));
    expect(group.frames.find(frame => frame.messageId === receipt)).toMatchObject({
      ...envelopeScene, conversation: scene, messageId: receipt,
    });
    await direct.subscribe(envelopeScene);
    expect(direct.frames.some(frame => frame.messageId === receipt)).toBe(false);
  });

  it('closes only the departing connection, preserves low-level targeting, and releases all sockets on stop', async () => {
    const { endpoint, connect } = await fixture();
    const first = await connect(), second = await connect();
    expect(endpoint.endpoint.connections()).toHaveLength(2);
    expect(endpoint.endpoint.connection('shared-bot')?.connectionId).toBe(second.ready.connectionId);
    endpoint.endpoint.send('shared-bot', JSON.stringify({ type: 'raw-client-test' }));
    await vi.waitFor(() => expect(second.frames.some(frame => frame.type === 'raw-client-test')).toBe(true));
    expect(first.frames.some(frame => frame.type === 'raw-client-test')).toBe(false);
    const firstClosed = new Promise<void>(resolve => first.client.once('close', () => resolve()));
    first.client.close();
    await firstClosed;
    await vi.waitFor(() => expect(endpoint.endpoint.connections()).toHaveLength(1));
    expect(endpoint.endpoint.connectionById(String(first.ready.connectionId))).toBeUndefined();
    expect(second.client.readyState).toBe(WebSocket.OPEN);
    const stopped = new Promise<number>(resolve => second.client.once('close', code => resolve(code)));
    await endpoint.stop();
    expect(await stopped).toBe(1001);
    expect(endpoint.endpoint.connections()).toHaveLength(0);
    expect(() => endpoint.endpoint.send('shared-bot', '{}')).toThrow();
  });

  it('owns native client connections without an Endpoint callback or parallel directory', () => {
    const socket = { send: vi.fn(), close: vi.fn() };
    const legacy: SandboxClientConnection = { target: 'legacy', owner: 'owner', socket, placeholder: false };
    class Client extends SandboxClient {
      constructor() { super(); this.connectionRecords.set('legacy', legacy); }
    }
    const client = new Client();
    expect(client.connection('legacy')).toMatchObject(legacy);
    expect(client.connectionById('missing')).toBeUndefined();
    client.send('legacy', 'raw payload');
    expect(socket.send).toHaveBeenCalledExactlyOnceWith('raw payload');
  });
});

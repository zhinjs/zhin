import { describe, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import type { EndpointEvent } from 'zhin.js/adapter';
import { endpointRuntimeOf } from '../../../../packages/im/adapter/src/endpoint-specification.js';
import { createEndpointHarness, createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { SandboxWsEndpoint, type sandboxConsoleUser } from '../src/endpoint.js';
import { resolveSandboxEndpoint } from '../src/protocol.js';
import { sandboxOperations } from './sandbox-operations.js';

// The ready frame is gated on a host `docker info` probe; keep this suite independent of the runner's Docker.
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile: (_file: string, _args: readonly string[], _options: object,
    callback: (error: Error | null, stdout: string) => void) => queueMicrotask(() => callback(null, 'synthetic-version')),
}));

type Frame = Record<string, unknown>;
type Principal = Parameters<typeof sandboxConsoleUser>[0];
const scene = { type: 'group', id: 'shared-room' } as const;

const user = (userId: string, permissions: readonly string[]): Principal => ({ kind: 'user', userId, username: userId, displayName: userId,
  credentialId: `c-${userId}`, grants: [{ scope: { kind: 'global' }, permissions: [...permissions] }], roles: [] } as Principal);
/** User A: the owner (global iam.manage); user B: an operator of the same Console. */
const owner = user('u-owner', ['iam.manage', 'self.chat-identity', 'endpoint.operate']);
const operator = user('u-operator', ['endpoint.operate']);

function fakeHttp() {
  let accept: ((connection: unknown) => void) | undefined;
  const http = {
    ws: () => ({ onConnection: (listener: (connection: unknown) => void) => { accept = listener; return () => { accept = undefined; }; }, close: () => undefined }),
    route: () => () => undefined,
    address: undefined,
  };
  const connect = async (principal: Principal) => {
    const frames: Frame[] = [];
    const listeners = new Set<(data: string) => void>();
    accept!({
      url: new URL('http://127.0.0.1/sandbox'), headers: new Headers(), principal, bufferedAmount: 0,
      send: (data: string) => frames.push(JSON.parse(data) as Frame),
      close: () => undefined,
      onMessage: (listener: (data: string) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
      onClose: () => () => undefined,
    });
    await vi.waitFor(() => expect(frames.some(frame => frame.type === 'ready')).toBe(true));
    const send = (payload: unknown) => { for (const listener of listeners) listener(JSON.stringify(payload)); };
    send({ op: 'subscribe', conversation: scene });
    await vi.waitFor(() => expect(frames.some(frame => frame.type === 'subscribed')).toBe(true));
    return { frames, send };
  };
  return { http, connect };
}

async function fixture() {
  const { http, connect } = fakeHttp();
  const receive = vi.fn(async (_input: unknown) => Object.freeze({ matched: true }));
  const events = vi.fn(async (event: EndpointEvent) => event.name === 'message.receive' ? receive(event.payload) : undefined);
  const endpoint = await createEndpointHarness(() => new SandboxWsEndpoint({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'sandbox'),
    http: http as never, defaults: resolveSandboxEndpoint({ id: 'shared-bot', owner: 'dev-user' }),
  }), { name: 'sandbox', capabilities: ['inbound', 'outbound'], operations: sandboxOperations, gateway: createTestEndpointEventGateway({ receive: events }) });
  await endpoint.start();
  endpoint.open();
  return { connect, receive, events, endpoint: endpoint.endpoint };
}


// console#64 ambient-picker-stale-and-sandbox: the groups pages opened on this endpoint are listed, so
// 「群聊插话 → 只在这些群」 can offer Sandbox groups.
describe('Sandbox group list', () => {
  it('lists the group conversations subscribed or written to', async () => {
    const { connect, endpoint } = await fixture();
    const listGroups = () => endpointRuntimeOf(endpoint).management!.listGroups!();
    const a = await connect(owner);
    await vi.waitFor(async () => expect(await listGroups()).toEqual([{ group_id: 'shared-room', name: 'shared-room' }]));
    a.send({ type: 'group', id: 'room-2', messageId: 'm1', content: 'hi' });
    a.send({ type: 'private', id: 'dm', messageId: 'm2', content: 'hi' });
    await vi.waitFor(async () => expect(await listGroups()).toEqual([
      { group_id: 'shared-room', name: 'shared-room' }, { group_id: 'room-2', name: 'room-2' },
    ]));
    void operator;
  });
});

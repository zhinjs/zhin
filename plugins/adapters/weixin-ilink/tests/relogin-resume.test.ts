import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { WeixinIlinkEndpoint } from '../src/endpoint.js';
import { WeixinIlinkStateStore } from '../src/credentials.js';
import { resolveWeixinIlinkConfig } from '../src/protocol.js';
import { idleIlinkTransport, idleIlinkUpdates } from './transport-fixture.js';

vi.mock('../src/login.js', async original => ({
  ...await original<typeof import('../src/login.js')>(),
  loginWithQr: vi.fn(async () => ({ botToken: 'new-token' })),
}));

afterEach(() => { vi.unstubAllGlobals(); });

// An expired session pauses the poll loop for an hour; a new login must not wait that out.
it('polls with the new token right after a relogin that follows an expired session', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ilink-relogin-'));
  const config = resolveWeixinIlinkConfig({ id: 'relogin-fixture', botToken: 'old-token', dataDir: directory });
  const tokens: (string | undefined)[] = [];
  const getUpdates = vi.fn((options: { token?: string; abortSignal?: AbortSignal }) => {
    tokens.push(options.token);
    return options.token === 'old-token' ? Promise.resolve({ errcode: -14, errmsg: 'session expired' }) : idleIlinkUpdates(options);
  });
  const endpoint = await createEndpointHarness(() => new WeixinIlinkEndpoint({ ...idleIlinkTransport,
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'relogin-fixture'), config,
    state: new WeixinIlinkStateStore(config.id, directory),
    resolveCredentials: async () => ({ botToken: 'old-token' }), getUpdates,
  }), { capabilities: ['inbound', 'outbound'], operations: ['typing'], gateway: createTestEventGateway({ receive: vi.fn(async () => undefined) }) });
  try {
    await endpoint.start(); endpoint.open();
    await vi.waitFor(() => expect(endpoint.endpoint.getHealth().pollingState).toBe('paused'));
    expect(tokens).toEqual(['old-token']);

    await endpoint.endpoint.relogin();
    await vi.waitFor(() => expect(tokens).toEqual(['old-token', 'new-token']));
    expect(endpoint.endpoint.getHealth().pollingState).toBe('polling');

    // The typing ticket lookup authenticates with the new session as well.
    const authorizations: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      authorizations.push(init.headers.Authorization!);
      return new Response(JSON.stringify({ ret: 0, typing_ticket: 'ticket' }));
    }));
    await expect(endpoint.endpoint.sendTyping('user', 1)).resolves.toBe(true);
    expect(authorizations).toEqual(['Bearer new-token', 'Bearer new-token']);
  } finally { await endpoint.stop(); rmSync(directory, { recursive: true, force: true }); }
});

it('ignores an expired reply for the old token that arrives while the relogin is still finishing', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ilink-relogin-race-'));
  const config = resolveWeixinIlinkConfig({ id: 'relogin-race', botToken: 'old-token', dataDir: directory });
  const tokens: (string | undefined)[] = [];
  let expireOldPoll!: () => void;
  const getUpdates = vi.fn((options: { token?: string; abortSignal?: AbortSignal }) => {
    tokens.push(options.token);
    if (options.token !== 'old-token') return idleIlinkUpdates(options);
    return new Promise<{ errcode: number }>(resolve => { expireOldPoll = () => resolve({ errcode: -14 }); });
  });
  const notifyStart = vi.fn(async (options: { token?: string }) => {
    if (options.token === 'new-token') {
      expireOldPoll();
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return {};
  });
  const endpoint = await createEndpointHarness(() => new WeixinIlinkEndpoint({ ...idleIlinkTransport, notifyStart,
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'relogin-race'), config,
    state: new WeixinIlinkStateStore(config.id, directory),
    resolveCredentials: async () => ({ botToken: 'old-token' }), getUpdates,
  }), { capabilities: ['inbound', 'outbound'], operations: ['typing'], gateway: createTestEventGateway({ receive: vi.fn(async () => undefined) }) });
  try {
    await endpoint.start(); endpoint.open();
    await vi.waitFor(() => expect(tokens).toEqual(['old-token']));
    await endpoint.endpoint.relogin();
    await vi.waitFor(() => expect(tokens.at(-1)).toBe('new-token'));
    expect(endpoint.endpoint.getHealth()).toMatchObject({ pollingState: 'polling' });
    expect(endpoint.endpoint.getHealth().sessionPausedUntil).toBeUndefined();
  } finally { await endpoint.stop(); rmSync(directory, { recursive: true, force: true }); }
});

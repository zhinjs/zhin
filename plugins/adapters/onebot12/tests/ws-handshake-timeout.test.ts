import { expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { createSilentUpgradeServer } from '../../test-utils/silent-upgrade-server.js';
import { OneBot12WsEndpoint } from '../src/ws-endpoint.js';
import { resolveOneBot12Config, type OneBot12WsConfig } from '../src/protocol.js';

const configured = vi.hoisted(() => [] as unknown[]);
// The real client with its real timeout handling, only 100 ms instead of the configured limit.
vi.mock('ws', async original => {
  const { default: WebSocket } = await original<typeof import('ws')>();
  return { default: class extends WebSocket {
    constructor(url: string, options: import('ws').ClientOptions) {
      configured.push(options.handshakeTimeout);
      super(url, { ...options, ...(options.handshakeTimeout ? { handshakeTimeout: 100 } : {}) });
    }
  } };
});

// Without a limit the attempt never settles, and neither start() nor the reconnect loop gets another try.
it('gives up on a server that accepts TCP and never answers the WebSocket upgrade', async () => {
  const server = await createSilentUpgradeServer();
  const endpoint = await createEndpointHarness(() => new OneBot12WsEndpoint({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'onebot12'),
    config: resolveOneBot12Config({ id: 'fixture', connection: 'ws', access_token: 'synthetic', platform: 'qq', userId: 'bot', url: `ws://127.0.0.1:${server.port}` }) as OneBot12WsConfig,
  }), { name: 'onebot12', capabilities: ['inbound', 'outbound'], operations: ['recall'], gateway: createTestEventGateway({ receive: vi.fn(async () => undefined) }) });
  const outcome = endpoint.start().then(() => 'started', (error: unknown) => error);
  try {
    await server.requested;
    expect(configured).toEqual([30_000]);
    expect(String(await outcome)).toContain('Opening handshake has timed out');
  } finally {
    await endpoint.stop();
    await server.close();
  }
});

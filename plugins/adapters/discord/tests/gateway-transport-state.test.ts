import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { Status } from 'discord.js';
import { WebSocketServer } from 'ws';
import { adapterFeatureId } from 'zhin.js/adapter';
import { capabilityId, rootPluginId } from 'zhin.js';
import { DiscordGatewayEndpoint } from '../src/endpoint.js';
import { resolveDiscordConfig } from '../src/protocol.js';
import { createEndpointHarness } from '../../test-utils/endpoint.js';

/** The installed discord.js client against a loopback gateway; only the REST gateway lookup is stubbed. */
async function connected() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  let admitResume!: () => void;
  const resumeAdmitted = new Promise<void>(resolve => { admitResume = resolve; });
  server.on('connection', (socket) => {
    const send = (packet: object) => socket.send(JSON.stringify(packet));
    send({ op: 10, d: { heartbeat_interval: 60_000 } });
    socket.on('message', (raw: Buffer) => {
      const packet = JSON.parse(raw.toString()) as { op: number };
      if (packet.op === 1) send({ op: 11, d: null });
      if (packet.op === 2) send({ op: 0, t: 'READY', s: 1, d: { v: 10, session_id: 'fixture', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg/',
        guilds: [], user: { id: '1', username: 'bot', discriminator: '0' }, application: { id: '1', flags: 0 } } });
      if (packet.op === 6) void resumeAdmitted.then(() => send({ op: 0, t: 'RESUMED', s: 2, d: {} }));
    });
  });
  const config = resolveDiscordConfig({ id: 'synthetic', token: 'synthetic', connection: 'gateway' });
  if (config.connection !== 'gateway') throw new Error('Expected Gateway configuration');
  const bot = await createEndpointHarness(() => {
    const endpoint = new DiscordGatewayEndpoint({ id: capabilityId(rootPluginId(), adapterFeatureId, 'discord'),
      config: { ...config, gatewayFaultProxyUrl: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/` } });
    endpoint.rest.get = async () => ({ url: 'wss://gateway.discord.gg/', shards: 1,
      session_start_limit: { total: 100, remaining: 100, reset_after: 60_000, max_concurrency: 1 } });
    return endpoint;
  }, { name: 'discord', capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'] });
  await bot.start(); bot.open();
  return { bot, server, admitResume, state: () => bot.index.describe()[0]?.transportState,
    async close() {
      admitResume(); await bot.stop();
      for (const socket of server.clients) socket.terminate();
      await new Promise<void>(resolve => server.close(() => resolve()));
    } };
}

it('shows a dropped gateway connection as reconnecting until the session is resumed', async () => {
  const f = await connected();
  try {
    expect(f.state()).toBe('open');
    for (const socket of f.server.clients) socket.terminate();
    await vi.waitFor(() => expect(f.state()).toBe('reconnecting'));
    f.admitResume();
    await vi.waitFor(() => expect(f.state()).toBe('open'), { timeout: 5_000 });
  } finally { await f.close(); }
});

it.each([4004, 4014])('shows the account as disconnected when the gateway closes with %i, which discord.js never retries', async (code) => {
  const f = await connected();
  try {
    for (const socket of f.server.clients) socket.close(code);
    await vi.waitFor(() => expect(f.state()).toBe('closed'));
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(f.state()).toBe('closed');
    expect(f.server.clients.size).toBe(0);
    // What discord.js's own guild timer does up to 15 s after an identify, also to a shard it gave up.
    for (const shard of f.bot.endpoint.ws.shards.values()) shard.status = Status.Ready;
    expect(f.state()).toBe('closed');
  } finally { await f.close(); }
});

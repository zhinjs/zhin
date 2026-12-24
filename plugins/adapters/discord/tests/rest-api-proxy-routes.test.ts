import https from 'node:https';
import tls from 'node:tls';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adapterFeature } from 'zhin.js/adapter';
import { capabilityId, rootPluginId } from '@zhin.js/kernel';
import { DiscordGatewayEndpoint } from '../src/endpoint.js';
import { resolveDiscordConfig, type ResolvedDiscordGatewayConfig } from '../src/protocol.js';
import { createDiscordRestApiAgent } from '../src/rest-api-proxy.js';
import { discordFixture } from './fixture.js';

it('routes slash-command registration and quoted-message lookup through restApiProxy, never directly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhin-discord-api-routes-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-subj', '/CN=discord.com', '-addext', 'subjectAltName=DNS:discord.com'], { stdio: 'ignore' });
  const ca = readFileSync(join(dir, 'cert.pem'));
  const requests: string[] = [];
  const server = https.createServer({ key: readFileSync(join(dir, 'key.pem')), cert: ca }, (request, response) => {
    requests.push(`${request.method} ${request.headers.host}${request.url} ${request.headers.authorization}`);
    request.resume(); request.once('end', () => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(request.method === 'PUT' ? [] : { id: 'm1', content: 'quoted', author: { id: 'u1', username: 'alice' } }));
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as { port: number };
  // Any connection that is not the loopback proxy is a bypass: record it and never let it leave the host.
  const direct: unknown[] = [];
  const original = tls.connect.bind(tls);
  const connect = vi.spyOn(tls, 'connect').mockImplementation(((options: tls.ConnectionOptions) => {
    if (options.host === '127.0.0.1' && options.port === port) return original({ ...options, ca });
    direct.push(options.host);
    throw new Error('direct connection');
  }) as typeof tls.connect);
  const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    direct.push(String(input));
    throw new Error('direct fetch');
  });
  const config = resolveDiscordConfig({
    id: 'main', token: 'fixture', connection: 'gateway', restApiProxy: { port },
    enableSlashCommands: true, globalCommands: true, slashCommands: [{ name: 'ping', description: 'ping' }],
  }) as ResolvedDiscordGatewayConfig;
  const endpoint = await discordFixture(() => new DiscordGatewayEndpoint({
    id: capabilityId(rootPluginId(), adapterFeature, 'discord'), config, restApiAgent: createDiscordRestApiAgent({ port }),
  }), () => ({ user: { id: '100000000000000001' } }));
  try {
    const started = await endpoint.start().then(() => undefined, (error: unknown) => error);
    expect(direct).toEqual([]);
    expect(started).toBeUndefined();
    expect(requests).toEqual(['PUT discord.com/api/v10/applications/100000000000000001/commands Bot fixture']);

    const conversation = { endpoint: { id: 'main', adapter: 'discord' }, kind: 'channel' as const, id: 'c1' };
    const lookup = await endpoint.index.resolveContent(endpoint.canonicalId, { kind: 'message', message: { conversation, id: 'm1' } }, {
      signal: new AbortController().signal, maxDepth: 2, maxEntries: 50, maxChars: 12_000,
    });
    expect(direct).toEqual([]);
    expect(lookup).toMatchObject({ status: 'resolved', value: { segments: [{ type: 'text', data: { text: 'quoted' } }] } });
    expect(requests[1]).toBe('GET discord.com/api/v10/channels/c1/messages/m1 Bot fixture');
  } finally {
    await endpoint.stop(); globalFetch.mockRestore(); connect.mockRestore();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(dir, { recursive: true, force: true });
  }
});

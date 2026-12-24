import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import { slackFixture } from './fixture.js';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { SlackEndpoint, type SlackSocketLike, type SlackWebClientLike } from '../src/endpoint.js';
import { resolveSlackConfig } from '../src/protocol.js';
import { slackSocketConnectionError } from '../src/socket-error.js';

it('shared lifecycle recreates SDK sockets, blocks stale callbacks and cancels reconnect on stop', async () => {
  vi.useFakeTimers();
  const sockets: Array<EventEmitter & { start: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const factory = vi.fn(() => {
    const socket = Object.assign(new EventEmitter(), { start: vi.fn(async () => {}), disconnect: vi.fn(async () => {}) });
    sockets.push(socket); return socket as unknown as SlackSocketLike;
  });
  const receive = vi.fn(async () => {});
  const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'slack'),
    config: resolveSlackConfig({ id: 'fixture', token: 'xoxb-fixture', appToken: 'xapp-fixture' }),
    createSocket: factory
  }, () => ({ auth: { test: async () => ({ user_id: 'BOT' }) } }) as SlackWebClientLike, { receive, send: vi.fn(async () => 'fixture') }, undefined);
  try {
    await endpoint.start(); endpoint.open();
    expect(endpoint.transportState).toBe('open');
    expect(factory.mock.calls[0]).toEqual([expect.objectContaining({ autoReconnectEnabled: false })]);
    sockets[0]!.emit('disconnected');
    expect(endpoint.transportState).not.toBe('open');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(2);
    expect(endpoint.transportState).toBe('open');
    const ack = vi.fn(async () => {});
    sockets[0]!.emit('slack_event', { ack, body: {} });
    expect(ack).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
    await endpoint.stop(); await vi.advanceTimersByTimeAsync(60_000);
    expect(endpoint.transportState).toBe('stopped');
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.disconnect).toHaveBeenCalled();
  } finally { await endpoint.stop(); vi.useRealTimers(); }
});

it('normalizes an undefined SDK startup rejection, cleans resources and permits a clean restart', async () => {
  const disconnect = vi.fn(async () => {});
  const socket = Object.assign(new EventEmitter(), { start: vi.fn().mockRejectedValueOnce(undefined).mockResolvedValue(undefined), disconnect });
  const create = () => slackFixture({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'slack'),
    config: resolveSlackConfig({ id: 'fixture', token: 'xoxb-fixture', appToken: 'xapp-fixture' }),
    createSocket: () => socket as unknown as SlackSocketLike
  }, () => ({ auth: { test: async () => ({ user_id: 'BOT' }) } }) as SlackWebClientLike, { receive: vi.fn(async () => {}), send: vi.fn(async () => 'fixture') }, undefined);
  let endpoint = await create();
  try {
    await expect(endpoint.start()).rejects.toThrow('SDK did not confirm a connection');
    expect(endpoint.transportState).toBe('stopped');
    expect(disconnect).toHaveBeenCalledTimes(1);
    endpoint = await create();
    await endpoint.start();
    expect(endpoint.transportState).toBe('open');
  } finally { await endpoint.stop(); }
});

it.each([
  ['the default connection', undefined, 'ECONNREFUSED'],
  ['a stream proxy for another gateway', { port: 18443, serverName: 'gateway.test' }, 'fault proxy refused'],
])('asks slack.com for the gateway with plain fetch and reports why %s failed', async (_, streamProxy, reason) => {
  const closed = createServer().listen(0, '127.0.0.1'); await once(closed, 'listening');
  const { port } = closed.address() as { port: number };
  await new Promise<void>(resolve => closed.close(() => resolve()));
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true, url: `wss://127.0.0.1:${port}/?ticket=private` }));
  const endpoint = await slackFixture({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'slack'),
    config: resolveSlackConfig({ id: 'fixture', token: 'xoxb-fixture', appToken: 'xapp-fixture', streamProxy }),
  }, () => ({ auth: { test: async () => ({ user_id: 'BOT' }) } }) as SlackWebClientLike, { receive: vi.fn(async () => {}), send: vi.fn(async () => 'fixture') });
  try {
    await expect(endpoint.start()).rejects.toThrow(reason);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(['https://slack.com/api/apps.connections.open']);
  } finally { await endpoint.stop(); fetch.mockRestore(); }
});

it('retains only allowlisted connection reasons and never logs raw SDK URLs or tokens', () => {
  expect(slackSocketConnectionError({ message: 'wss://secret/?token=private', original: { code: 'ECONNREFUSED' } }).message).toBe('Slack Socket Mode connection failed (ECONNREFUSED)');
  expect(slackSocketConnectionError(new Error('wss://secret/?token=private')).message).not.toContain('private');
  expect(slackSocketConnectionError({ code: 'slack_webapi_request_error', original: { message: 'fetch failed', cause: { code: 'ENOTFOUND' } } }).message).toBe('Slack Socket Mode connection failed (ENOTFOUND)');
  expect(slackSocketConnectionError({ original: { message: 'Slack Stream proxy gateway identity changed; update fixed upstream before retrying' } }).message).toContain('fault proxy refused');
});

it('preserves Slack PlatformError auth/API codes with auth classification hints without leaking secrets', () => {
  for (const authCode of ['invalid_auth', 'not_authed', 'token_revoked', 'account_inactive', 'missing_scope']) {
    const err = slackSocketConnectionError({
      code: 'slack_webapi_platform_error',
      message: `An API error occurred: ${authCode} https://wss-secret.slack.com/?token=xapp-secret`,
      data: { ok: false, error: authCode },
    });
    expect(err.message).toContain(authCode);
    expect(err.message).toMatch(/401|token/iu);
    expect(err.message).not.toContain('xapp-secret');
    expect(err.message).not.toContain('wss-secret');
  }

  expect(
    slackSocketConnectionError({ original: { message: 'An API error occurred: invalid_auth' } }).message,
  ).toContain('invalid_auth');
  expect(
    slackSocketConnectionError({ data: { ok: false, error: 'ratelimited' } }).message,
  ).toBe('Slack Socket Mode API error (ratelimited)');
  expect(
    slackSocketConnectionError({ statusCode: 401, message: 'wss://secret/?token=leak' }).message,
  ).toContain('401');
  expect(
    slackSocketConnectionError({ statusCode: 401, message: 'wss://secret/?token=leak' }).message,
  ).not.toContain('leak');
});

import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpHostToken } from '@zhin.js/http';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import type { Endpoint, EndpointDesiredRepository, EndpointDesiredSnapshot } from 'zhin.js/adapter';
import { createAdapterHarness, createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { wsConnectionFromMock } from '../../test-utils/http.js';
import napcat from '../adapters/napcat/index.js';
import onebot11 from '../../onebot11/adapters/onebot11/index.js';
import sandbox from '../../sandbox/adapters/sandbox/index.js';
import { resolveNapCatConfig } from '../src/protocol.js';
import { NapCatWsEndpoint } from '../src/ws-endpoint.js';
import { NapCatWssEndpoint } from '../src/wss-endpoint.js';
import { resolveOneBot11Config } from '../../onebot11/src/protocol.js';
import { OneBot11WsEndpoint } from '../../onebot11/src/ws-endpoint.js';
import { OneBot11WssEndpoint } from '../../onebot11/src/wss-endpoint.js';

function socket() {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  return {
    readyState: 1, send: vi.fn<(data: string) => void>(), close: vi.fn(), ping: vi.fn(),
    on(event: string, listener: (...args: unknown[]) => void) { listeners.set(event, [...(listeners.get(event) ?? []), listener]); },
    emit(event: string, ...args: unknown[]) { for (const listener of listeners.get(event) ?? []) listener(...args); },
  };
}
const kicked = { post_type: 'notice', notice_type: 'bot_offline', self_id: 10001, user_id: 10001, tag: 'KickedOffLine', message: '已在别处登录' };
const heartbeat = (online: boolean) => ({ post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 10001, status: { online, good: online }, interval: 30_000 });
const id = (name: string) => capabilityId(rootPluginId(), featureId('zhin.adapter'), name);

afterEach(() => vi.useRealTimers());

describe.each(['napcat', 'onebot11'] as const)('%s account connection', kind => {
  async function forward(sockets: ReturnType<typeof socket>[]) {
    let next = 0;
    const raw = { connection: 'ws' as const, id: 'bot', url: 'ws://localhost:1', access_token: 'typed', reconnect_interval: 10, heartbeat_interval: 60_000 };
    const createWebSocket = () => { const ws = sockets[next++]!; queueMicrotask(() => ws.emit('open')); return ws; };
    return createEndpointHarness<Endpoint>(() => kind === 'napcat'
      ? new NapCatWsEndpoint({ id: id(kind), config: resolveNapCatConfig(raw) as never, createWebSocket })
      : new OneBot11WsEndpoint({ id: id(kind), config: resolveOneBot11Config(raw) as never, createWebSocket }), { name: kind, operations: kind === 'napcat' ? ['recall', 'reaction'] : ['recall'], capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway() });
  }
  async function reverse() {
    let accept!: (connection: unknown) => void;
    const http = { ws: () => ({ onConnection(fn: typeof accept) { accept = fn; return vi.fn(); } }) } as never;
    const raw = { connection: 'wss' as const, id: 'bot', path: '/bot', access_token: 'right', heartbeat_interval: 60_000 };
    const bot = await createEndpointHarness<Endpoint>(() => kind === 'napcat'
      ? new NapCatWssEndpoint({ id: id(kind), http, config: resolveNapCatConfig(raw) as never })
      : new OneBot11WssEndpoint({ id: id(kind), http, config: resolveOneBot11Config(raw) as never }), { name: kind, operations: kind === 'napcat' ? ['recall', 'reaction'] : ['recall'], capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway() });
    const connect = (ws: ReturnType<typeof socket>, token: string) => accept(wsConnectionFromMock({ socket: ws,
      request: { headers: { authorization: `Bearer ${token}` }, url: '/', socket: { remoteAddress: '10.0.0.2' } } }));
    return { bot, connect };
  }

  it.each(['forward', 'reverse'] as const)('reports the kicked account as offline with a reason, and back online (%s)', async direction => {
    vi.useFakeTimers();
    const ws = socket();
    const setup = direction === 'forward' ? { bot: await forward([ws]) } : await reverse();
    await setup.bot.start(); setup.bot.open();
    if ('connect' in setup) setup.connect(ws, 'right');
    await vi.advanceTimersByTimeAsync(0);
    const row = () => setup.bot.index.describe()[0]!;
    expect(row()).toMatchObject({ connected: true, status: 'online' });
    ws.emit('message', JSON.stringify(kicked));
    expect(row()).toMatchObject({ connected: false, transportState: 'closed', startFailure: { code: 'account_offline' } });
    expect(row().startFailure!.message).toContain('QQ 已掉线');
    ws.emit('message', JSON.stringify(heartbeat(false)));
    expect(row().connected).toBe(false);
    ws.emit('message', JSON.stringify(heartbeat(true)));
    expect(row()).toMatchObject({ connected: true, status: 'online' });
    expect(row().startFailure).toBeUndefined();
    await setup.bot.stop();
  });

  it('explains a token the peer refuses, steadily across reconnects', async () => {
    vi.useFakeTimers();
    const first = socket(), second = socket();
    const bot = await forward([first, second]);
    await bot.start(); bot.open();
    const row = () => bot.index.describe()[0]!;
    for (const ws of [first, second]) {
      ws.emit('message', JSON.stringify({ status: 'failed', retcode: 1403, data: null, message: 'token验证失败' }));
      expect(row()).toMatchObject({ connected: false, status: 'offline', startFailure: { code: 'peer_refused_token', category: 'auth' } });
      if (ws === second) break;
      ws.emit('close', 1000, '');
      expect(row()).toMatchObject({ connected: false, status: 'offline', startFailure: { code: 'peer_refused_token' } });
      await vi.advanceTimersByTimeAsync(10);
      expect(row().connected).toBe(false);
    }
    await bot.stop();
  });

  it('explains a reverse peer that presents the wrong token until the right one connects', async () => {
    vi.useFakeTimers();
    const { bot, connect } = await reverse();
    await bot.start(); bot.open();
    const refused = socket(), accepted = socket();
    connect(refused, 'wrong'); await vi.advanceTimersByTimeAsync(0);
    expect(refused.close).toHaveBeenCalled();
    expect(bot.index.describe()[0]).toMatchObject({ connected: false, transportState: 'idle', startFailure: { code: 'token_mismatch', category: 'auth' } });
    connect(accepted, 'right'); await vi.advanceTimersByTimeAsync(0);
    expect(bot.index.describe()[0]).toMatchObject({ connected: true });
    expect(bot.index.describe()[0]!.startFailure).toBeUndefined();
    await bot.stop();
  });

  async function saved(config: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    let state: EndpointDesiredSnapshot = { revision: 1, endpoints: [{ instanceId: 'one', canonicalId: id(kind), endpointId: 'bot', revision: 1, desiredEnabled: false, config: { id: 'bot', ...config }, ...extra }] };
    const repository: EndpointDesiredRepository = { load: async () => state,
      compareAndSet: async (_adapter, _revision, endpoints, commitId) => (state = structuredClone({ revision: state.revision + 1, endpoints, commitId })) };
    const http = { ws: () => ({ onConnection: () => vi.fn() }) };
    const harness = await createAdapterHarness<never>((kind === 'napcat' ? napcat : onebot11) as never, { id: 'bot' } as never,
      { name: kind, repository, resources: new Map([[httpHostToken.id, http]]) });
    await harness.start(); harness.open();
    return { harness, config: () => state.endpoints[0]!.config, record: () => state.endpoints[0]!, accountId: () => harness.index.connection(kind, 'bot')?.selfUserId, patch: (values: Record<string, unknown>) => harness.adapter.patchConfiguration('one', harness.adapter.revision, values) };
  }
  it('saves a corrected reverse token without asking who the account is', async () => {
    const account = await saved({ connection: 'wss', path: '/bot', access_token: 'typo' }, { platformUserId: '10001' });
    await account.patch({ access_token: 'right' });
    expect(account.config().access_token).toBe('right');
    await account.harness.stop();
  });
  it('lets a first setup that never connected be corrected, but not an account that is known', async () => {
    const wrong = { connection: 'ws', url: 'ws://127.0.0.1:9', access_token: 'typo' };
    const fresh = await saved(wrong);
    await fresh.patch({ url: 'ws://127.0.0.1:10', access_token: 'right' });
    expect(fresh.config()).toMatchObject({ url: 'ws://127.0.0.1:10', access_token: 'right' });
    await fresh.patch({ connection: 'wss', path: '/bot' });
    expect(fresh.config().connection).toBe('wss');
    await fresh.harness.stop();

    const known = await saved(wrong, { platformUserId: '10001' });
    await expect(known.patch({ url: 'ws://127.0.0.1:10' })).rejects.toMatchObject({ code: 'unavailable', operatorMessage: expect.stringContaining('连不上') });
    await expect(known.patch({ connection: 'wss', path: '/bot' })).rejects.toMatchObject({ code: 'unsupported', operatorMessage: expect.stringContaining('没法确认') });
    expect(known.config().url).toBe('ws://127.0.0.1:9');
    await known.harness.stop();
  });
  /** A OneBot peer that logs one account in and checks the token like NapCat does. */
  async function peer(selfId: number, token: string, options: { hello?: Promise<void>; login?: () => Promise<unknown> } = {}) {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise(resolve => server.once('listening', resolve));
    server.on('connection', (client, request) => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        client.send(JSON.stringify({ status: 'failed', retcode: 1403, data: null, message: 'token验证失败', echo: null }));
        client.close();
        return;
      }
      void Promise.resolve(options.hello).then(() => client.send(JSON.stringify({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'connect', self_id: selfId })));
      client.on('message', async raw => {
        const { action, echo } = JSON.parse(String(raw)) as { action: string; echo: string };
        const data = action === 'get_status' ? { online: true, good: true } : await options.login?.() ?? { user_id: selfId, nickname: 'bot' };
        client.send(JSON.stringify({ status: 'ok', retcode: 0, data, echo }));
      });
    });
    return { url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => {
      for (const client of server.clients) client.terminate();
      return new Promise(resolve => server.close(resolve));
    } };
  }
  it('remembers which QQ an account is, so another one cannot take its place after a stop', async () => {
    const first = await peer(10001, 'first'), second = await peer(20002, 'second');
    const account = await saved({ connection: 'ws', url: first.url, access_token: 'first', reconnect_interval: 60_000 }, { desiredEnabled: true });
    await vi.waitFor(() => expect(account.accountId()).toBe('10001'));
    // Learning it writes nothing by itself; it is saved with the change the user makes.
    expect(account.harness.adapter.revision).toBe(1);
    await account.harness.adapter.stop('one', 1);
    expect(account.record()).toMatchObject({ desiredEnabled: false, platformUserId: '10001' });
    await first.close();
    await expect(account.patch({ url: second.url, access_token: 'wrong' })).rejects.toMatchObject({ operatorMessage: expect.stringContaining('access_token 不对') });
    await expect(account.patch({ url: second.url, access_token: 'second' })).rejects.toMatchObject({ operatorMessage: expect.stringContaining('另一个平台账号') });
    expect(account.config().url).toBe(first.url);
    await account.harness.stop();
    await second.close();
  });
  it('checks again when the account comes online while an edit is being verified', async () => {
    const hello = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>(), answer = Promise.withResolvers<void>();
    let editing = false;
    // The old connection cannot say who it is yet, so the edit starts out as "unknown".
    const first = await peer(10001, 'first', { hello: hello.promise, login: async () => {
      if (editing) { asked.resolve(); await answer.promise; }
      return { user_id: 0 };
    } });
    const second = await peer(20002, 'second');
    const account = await saved({ connection: 'ws', url: first.url, access_token: 'first', reconnect_interval: 60_000 }, { desiredEnabled: true });
    editing = true;
    const outcome = expect(account.patch({ url: second.url, access_token: 'second' }))
      .rejects.toMatchObject({ operatorMessage: expect.stringContaining('另一个平台账号') });
    await asked.promise;
    hello.resolve();
    await vi.waitFor(() => expect(account.accountId()).toBe('10001'));
    answer.resolve();
    await outcome;
    expect(account.config().url).toBe(first.url);
    await account.harness.stop();
    await Promise.all([first.close(), second.close()]);
  });
  it('has no account after an install with an empty block, and takes the first one without a migration', async () => {
    let state: EndpointDesiredSnapshot | undefined;
    const repository: EndpointDesiredRepository = { load: async () => state,
      compareAndSet: async (_adapter, _revision, endpoints, commitId) => (state = structuredClone({ revision: (state?.revision ?? 0) + 1, endpoints, commitId })) };
    const harness = await createAdapterHarness<never>((kind === 'napcat' ? napcat : onebot11) as never, {} as never, { name: kind, repository });
    await harness.start(); harness.open();
    expect(harness.index.describe()).toEqual([]);
    expect(harness.adapter.needsMigration).toBe(false);
    await harness.adapter.add(harness.adapter.revision, { endpointId: '10001', config: { id: '10001', connection: 'ws', url: 'ws://127.0.0.1:9' } });
    expect(harness.adapter.list().map(entry => entry.endpointId)).toEqual(['10001']);
    await harness.stop();
  });
  it('keeps a half-filled block as an account, so its mistake stays visible', async () => {
    const repository: EndpointDesiredRepository = { load: async () => undefined, compareAndSet: async () => { throw new Error('unused'); } };
    const harness = await createAdapterHarness<never>((kind === 'napcat' ? napcat : onebot11) as never, { url: '' } as never, { name: kind, repository });
    await harness.start().catch(() => undefined);
    expect(harness.adapter.list()).toHaveLength(1);
    await harness.stop();
  });
});

it('keeps the default account of an adapter that runs without configuration', async () => {
  const repository: EndpointDesiredRepository = { load: async () => undefined, compareAndSet: async () => { throw new Error('unused'); } };
  const harness = await createAdapterHarness<never>(sandbox as never, {} as never, { name: 'sandbox', repository });
  expect(harness.adapter.acceptsConfiguration({ id: 'sandbox' })).toBe(true);
  await harness.start().catch(() => undefined);
  expect(harness.adapter.list()).toHaveLength(1);
  await harness.stop();
});

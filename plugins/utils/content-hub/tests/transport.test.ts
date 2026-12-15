import { ContentHub } from '../src/hub.js';
import { PostDeckLink } from '../src/link.js';
import { resolveContentHubConfig } from '../src/config.js';
import { mountContentHub } from '../src/transport.js';
import { FakeSocket, hello, memoryState, target } from './fakes.js';

type Handler = (request: Request, context: { url: URL; remoteAddress?: string }) => Promise<Response>;

function setup(config = resolveContentHubConfig({ postdeckToken: 'secret' })) {
  let onConnection: ((connection: unknown) => void) | undefined;
  let handler: Handler | undefined;
  const released: string[] = [];
  const http = {
    ws: (path: string, options?: { auth?: string }) => {
      expect(path).toBe(config.postdeckPath);
      expect(options).toEqual({ auth: 'protocol' });
      return { onConnection: (listener: (c: unknown) => void) => { onConnection = listener; return () => released.push('ws-listener'); },
        close: () => released.push('ws') };
    },
    route: (method: string, path: string, h: Handler) => {
      expect([method, path]).toEqual(['POST', config.eventsPath]);
      handler = h;
      return () => released.push('route');
    },
  };
  const sent: string[] = [];
  const hub = new ContentHub({ state: memoryState(), send: async (_to, text) => { sent.push(text); } });
  const link = new PostDeckLink({ onHello: () => undefined, onEvent: async e => { await hub.receive(e); } });
  const release = mountContentHub(http as never, config, link, hub, () => undefined);
  const connect = (url: string, remoteAddress = '203.0.113.5') => {
    const socket = Object.assign(new FakeSocket(), { url: new URL(url), headers: new Headers(), remoteAddress });
    onConnection!(socket);
    return socket;
  };
  const post = (body: unknown, headers: Record<string, string> = {}, remoteAddress = '203.0.113.5') =>
    handler!(new Request('http://bot.test/content-hub/events', { method: 'POST', headers, body: JSON.stringify(body) }),
      { url: new URL('http://bot.test/content-hub/events'), remoteAddress });
  return { hub, link, sent, connect, post, release, released, handler: () => handler! };
}

describe('content-hub transport', () => {
  it('admits PostDeck only with the access token in the query string', () => {
    const { connect, link } = setup();
    const denied = connect('wss://bot.test/content-hub/postdeck?access_token=wrong');
    expect(denied.closed?.code).toBe(4401);
    const ok = connect('wss://bot.test/content-hub/postdeck?access_token=secret');
    ok.push(hello());
    expect(link.online).toBe(true);
  });

  it('accepts only loopback peers when no token is configured', () => {
    const { connect } = setup(resolveContentHubConfig({ postdeckToken: '${CONTENT_HUB_TOKEN}' }));
    expect(connect('ws://bot.test/content-hub/postdeck').closed?.code).toBe(4401);
    expect(connect('ws://127.0.0.1/content-hub/postdeck', '127.0.0.1').closed).toBeUndefined();
  });

  it('takes webhook events with a Bearer token, wrapped or bare, and dedupes', async () => {
    const { hub, post, sent } = setup();
    await hub.subscribe(target, ['normal'], 'owner');
    expect((await post({ id: 'f1', kind: 'factory.failed', level: 'normal' })).status).toBe(401);
    const auth = { authorization: 'Bearer secret' };
    const first = await post({ id: 'f1', kind: 'factory.failed', level: 'normal', reason: '已发布，不能改' }, auth);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, duplicate: false });
    expect(await (await post({ v: 1, type: 'event', event: { id: 'f1', kind: 'factory.failed', level: 'normal' } }, auth)).json())
      .toEqual({ ok: true, duplicate: true });
    expect(sent).toEqual(['🔵 自影｜自影出片失败\n原因：已发布，不能改']);
    const rejected = await post({ kind: 'x' }, auth);
    expect(rejected.status).toBe(200);
    expect(await rejected.json()).toMatchObject({ ok: false, rejected: true });
  });

  it('takes the webhook token only from the Authorization header and caps chunked bodies', async () => {
    const { post, handler } = setup();
    const query = await handler()(new Request('http://bot.test/content-hub/events?access_token=secret', { method: 'POST', body: '{}' }),
      { url: new URL('http://bot.test/content-hub/events?access_token=secret'), remoteAddress: '203.0.113.5' });
    expect(query.status).toBe(401);
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      for (let i = 0; i < 70; i++) controller.enqueue(new Uint8Array(1024).fill(32));
      controller.close();
    } });
    const chunked = await handler()(new Request('http://bot.test/content-hub/events', { method: 'POST', body, headers: { authorization: 'Bearer secret' }, duplex: 'half' } as RequestInit),
      { url: new URL('http://bot.test/content-hub/events'), remoteAddress: '203.0.113.5' });
    expect(chunked.status).toBe(413);
    expect((await post({ id: 'ok', kind: 'run.published' }, { authorization: 'Bearer wrong' })).status).toBe(401);
  });

  it('releases the socket and route', () => {
    const { release, released } = setup();
    release();
    expect(released.sort()).toEqual(['route', 'ws', 'ws-listener']);
  });
});

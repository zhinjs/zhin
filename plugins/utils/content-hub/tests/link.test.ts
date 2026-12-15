import { PostDeckLink, PostDeckOfflineError } from '../src/link.js';
import { FakeSocket, eventFrame, flush, hello } from './fakes.js';

function setup(now = { value: 1_000 }) {
  const events: string[] = [];
  const hellos: unknown[] = [];
  const link = new PostDeckLink({ now: () => now.value, serverVersion: 'test', commandTimeoutMs: 50,
    onHello: h => { hellos.push(h); }, onEvent: async e => { events.push(e.id); } });
  return { link, events, hellos, now };
}

describe('PostDeckLink', () => {
  it('answers hello with hello.ok and acks events after handling them', async () => {
    const { link, events } = setup();
    const socket = new FakeSocket();
    link.accept(socket);
    socket.push(hello());
    expect(socket.last('hello.ok')).toEqual({ v: 1, type: 'hello.ok', server: 'test' });
    expect(link.online).toBe(true);
    socket.push(eventFrame('e1'));
    socket.push(eventFrame('e2', {}, 2));
    await flush();
    expect(events).toEqual(['e1', 'e2']);
    expect(socket.sent.filter(f => f.type === 'ack').map(f => f.id)).toEqual(['e1', 'e2']);
  });

  it('does not ack an event whose handling failed, so PostDeck resends it', async () => {
    const socket = new FakeSocket();
    const link = new PostDeckLink({ onHello: () => undefined, onEvent: async () => { throw new Error('db down'); }, warn: () => undefined });
    link.accept(socket);
    socket.push(hello());
    socket.push(eventFrame('e1'));
    await flush();
    expect(socket.last('ack')).toBeUndefined();
  });

  it('requires hello first and rejects other protocol versions', () => {
    const { link } = setup();
    const early = new FakeSocket();
    link.accept(early);
    early.push(eventFrame('e1'));
    expect(early.closed?.code).toBe(4002);
    const old = new FakeSocket();
    link.accept(old);
    old.push({ ...hello(), v: 2 });
    expect(old.last('hello.reject')).toMatchObject({ type: 'hello.reject' });
    expect(old.closed?.code).toBe(4003);
  });

  it('answers ping with pong and drops a silent peer after 60 s', () => {
    const { link, now } = setup();
    const socket = new FakeSocket();
    link.accept(socket);
    socket.push(hello());
    socket.push({ v: 1, type: 'ping' });
    expect(socket.last('pong')).toEqual({ v: 1, type: 'pong' });
    now.value += 59_000; link.tick();
    expect(socket.closed).toBeUndefined();
    now.value += 1_000; link.tick();
    expect(socket.closed?.code).toBe(4008);
    expect(link.online).toBe(false);
    expect(link.lastHello?.hello.version).toBe('0.4.18');
  });

  it('replaces an older connection with a newer one', () => {
    const { link } = setup();
    const first = new FakeSocket();
    const second = new FakeSocket();
    link.accept(first);
    first.push(hello());
    link.accept(second);
    expect(first.closed?.code).toBe(4000);
    expect(link.online).toBe(false);
    first.push(hello());
    expect(first.last('hello.ok')).toBeDefined();
    expect(link.online).toBe(false);
    second.push(hello());
    expect(link.online).toBe(true);
  });

  it('sends commands and resolves with their result', async () => {
    const { link } = setup();
    await expect(link.command('status')).rejects.toBeInstanceOf(PostDeckOfflineError);
    const socket = new FakeSocket();
    link.accept(socket);
    socket.push(hello());
    const pending = link.command('mailbox.refresh', {}, { expiresAt: 5 });
    const frame = socket.last('command')!;
    expect(frame).toMatchObject({ v: 1, type: 'command', name: 'mailbox.refresh', args: {}, expiresAt: 5 });
    socket.push({ v: 1, type: 'result', id: frame.id, ok: false, error: '令牌失效' });
    await expect(pending).resolves.toEqual({ ok: false, data: undefined, error: '令牌失效' });
  });

  it('times out and fails pending commands when the socket closes', async () => {
    const { link } = setup();
    const socket = new FakeSocket();
    link.accept(socket);
    socket.push(hello());
    await expect(link.command('status')).rejects.toThrow('没有在时限内回复');
    const pending = link.command('status', {}, { timeoutMs: 10_000 });
    socket.close();
    await expect(pending).rejects.toBeInstanceOf(PostDeckOfflineError);
  });
});

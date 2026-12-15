import { isUntrustedContent } from 'zhin.js';
import { ContentHub } from '../src/hub.js';
import { PostDeckLink } from '../src/link.js';
import type { ContentHubRuntime } from '../src/runtime.js';
import status from '../commands/hub/status/index.js';
import events from '../commands/hub/events/index.js';
import refresh from '../commands/hub/refresh/index.js';
import subscribe from '../commands/hub/subscribe/[[levels]]/index.js';
import unsubscribe from '../commands/hub/unsubscribe/index.js';
import { FakeSocket, hello, memoryState, target } from './fakes.js';

function text(reply: unknown): string {
  return isUntrustedContent(reply) ? String(reply.content) : String(reply);
}

function setup() {
  const hub = new ContentHub({ state: memoryState(), send: async () => undefined });
  const link = new PostDeckLink({ onHello: () => undefined, onEvent: async e => { await hub.receive(e); } });
  const runtime: ContentHubRuntime = { hub, link, config: { postdeckPath: '/p', eventsPath: '/e', secured: true } };
  const run = async (command: unknown, extra: Record<string, unknown> = {}) => {
    const definition = command as { execute: (context: unknown) => Promise<unknown> };
    return text(await definition.execute({ use: () => runtime, params: {}, args: [],
      input: { conversation: target, sender: { id: 'owner' }, content: '' }, ...extra }));
  };
  return { hub, link, run };
}

describe('content-hub commands', () => {
  it('declares owner-only permits on commands that change things', () => {
    for (const command of [refresh, subscribe, unsubscribe]) expect((command as { permit?: string[] }).permit).toEqual(['owner']);
    expect((status as { permit?: string[] }).permit).toBeUndefined();
  });

  it('subscribes, reports status and unsubscribes', async () => {
    const { run, link } = setup();
    expect(await run(status)).toContain('PostDeck 还没连过来');
    expect(await run(subscribe, { params: { levels: '全部' } })).toBe('这个会话会收到紧急、普通、安静级别的内容通知');
    const socket = new FakeSocket();
    link.accept(socket);
    socket.push(hello());
    const report = await run(status);
    expect(report).toContain('PostDeck 在线（0.4.18）');
    expect(report).toContain('博客园：已登录，自动发布开');
    expect(report).toContain('通知订阅：1 个会话');
    expect(await run(unsubscribe)).toBe('已取消，这个会话不再收内容通知');
    expect(await run(subscribe, { params: { levels: '大声' } })).toContain('不认识的级别');
  });

  it('lists events and reports PostDeck offline for refresh', async () => {
    const { run, hub } = setup();
    expect(await run(events)).toBe('还没有收到任何事件');
    await hub.receive({ id: 'e', kind: 'run.published', level: 'quiet', time: 1, origin: 'postdeck', title: 'T' });
    expect(await run(events)).toBe('1. ⚪ PostDeck｜已发布\n标题：T');
    expect(await run(refresh)).toBe('PostDeck 离线：浏览器没开或扩展没连上 zhin');
  });
});

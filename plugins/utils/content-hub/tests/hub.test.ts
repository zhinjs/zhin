import { ContentHub, ContentHubInputError, RECENT_KEY, EVENT_HISTORY_LIMIT, eventKey, SUBSCRIPTION_LIMIT, formatEvent, parseLevels } from '../src/hub.js';
import { parseEvent } from '../src/protocol.js';
import { group, memoryState, target } from './fakes.js';

function setup(enabled = () => true) {
  const state = memoryState();
  const sent: { target: unknown; text: string }[] = [];
  const hub = new ContentHub({ state, isEnabledFor: enabled, now: () => 42, platformName: id => id === 'cnblogs' ? '博客园' : undefined,
    send: async (to, text) => { sent.push({ target: to, text }); } });
  return { hub, sent, state };
}

const event = (id: string, level = 'normal', extra: Record<string, unknown> = {}) =>
  parseEvent({ id, kind: 'run.failed', level, time: 1, platform: 'cnblogs', title: '新版本', reason: '登录失效', ...extra }, 'postdeck');

describe('ContentHub', () => {
  it('routes events to subscribers by level and dedupes by id', async () => {
    const { hub, sent } = setup();
    await hub.subscribe(target, ['urgent', 'normal'], 'owner');
    await hub.subscribe(group, ['quiet'], 'owner');
    expect(await hub.receive(event('e1'))).toBe(true);
    expect(await hub.receive(event('e1'))).toBe(false);
    expect(await hub.receive(event('e2', 'quiet'))).toBe(true);
    expect(sent.map(s => s.target)).toEqual([target, group]);
    expect(sent[0]!.text).toBe('🔵 博客园｜发布失败\n标题：新版本\n原因：登录失效');
  });

  it('skips conversations where the plugin is disabled and survives send failures', async () => {
    const state = memoryState();
    const sent: unknown[] = [];
    const hub = new ContentHub({ state, isEnabledFor: to => to.id !== 'ops', warn: () => undefined,
      send: async to => { if (to.id === 'owner') throw new Error('offline'); sent.push(to); } });
    await hub.subscribe(target, ['normal'], 'owner');
    await hub.subscribe(group, ['normal'], 'owner');
    await hub.subscribe({ ...group, id: 'other' }, ['normal'], 'owner');
    await expect(hub.receive(event('e1'))).resolves.toBe(true);
    expect(sent).toEqual([{ ...group, id: 'other' }]);
  });

  it('keeps a bounded history of large events within the state value cap, newest first', async () => {
    const { hub, state } = setup();
    const big = { title: 't'.repeat(200), reason: 'r'.repeat(500), url: `https://x.test/${'p'.repeat(1500)}`,
      actions: Array.from({ length: 5 }, (_, i) => ({ label: `a${i}`, command: { name: 'run.retry', args: { runId: 'x'.repeat(2000) } } })) };
    for (let i = 0; i < EVENT_HISTORY_LIMIT + 3; i++) expect(await hub.receive(event(`e${i}`, 'quiet', big))).toBe(true);
    expect(await hub.receive(event('e0', 'quiet', big))).toBe(false);
    expect((state.data.get(RECENT_KEY) as unknown[]).length).toBe(EVENT_HISTORY_LIMIT);
    expect((await hub.recentEvents(2)).map(e => e.id)).toEqual([`e${EVENT_HISTORY_LIMIT + 2}`, `e${EVENT_HISTORY_LIMIT + 1}`]);
  });

  it('notifies a resent event whose first notification never finished', async () => {
    const { hub, sent, state } = setup();
    await hub.subscribe(target, ['normal'], 'owner');
    await state.update(eventKey('e1'), () => ({ ...event('e1'), receivedAt: 1, notified: false }));
    expect(await hub.receive(event('e1'))).toBe(false);
    expect(sent).toHaveLength(1);
    expect(await hub.receive(event('e1'))).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('replaces, limits and removes subscriptions', async () => {
    const { hub } = setup();
    await hub.subscribe(target, ['urgent'], 'owner');
    await hub.subscribe(target, ['quiet'], 'owner');
    expect((await hub.subscriptions()).map(s => s.levels)).toEqual([['quiet']]);
    for (let i = 1; i < SUBSCRIPTION_LIMIT; i++) await hub.subscribe({ ...group, id: `g${i}` }, ['normal'], 'owner');
    await expect(hub.subscribe({ ...group, id: 'one-too-many' }, ['normal'], 'owner')).rejects.toBeInstanceOf(ContentHubInputError);
    expect(await hub.unsubscribe(target)).toBe(true);
    expect(await hub.unsubscribe(target)).toBe(false);
  });

  it('formats factory events, links and unknown kinds', () => {
    expect(formatEvent(parseEvent({ id: 'f', kind: 'factory.produced', level: 'quiet', source: { tag: 'clip-2026-12-16-chengyu', order: 'ord-1' } }, 'factory')))
      .toBe('⚪ 自影｜自影出片了\n内容：clip-2026-12-16-chengyu');
    expect(formatEvent(parseEvent({ id: 'u', kind: 'run.new-thing', level: 'urgent', actions: [{ label: '打开', url: 'https://x.test/a' }] }, 'postdeck')))
      .toBe('🔴 PostDeck｜run.new-thing\n打开：https://x.test/a');
  });

  it('parses level words', () => {
    expect(parseLevels('')).toEqual(['urgent', 'normal']);
    expect(parseLevels('全部')).toEqual(['urgent', 'normal', 'quiet']);
    expect(parseLevels('紧急，quiet')).toEqual(['urgent', 'quiet']);
    expect(() => parseLevels('大声')).toThrow('不认识的级别');
  });
});

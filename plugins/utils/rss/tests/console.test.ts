import { afterEach, describe, expect, it, vi } from 'vitest';
import * as feeds from '../src/feed.js';
import { PluginConsoleRpcError, type PluginConsoleRpcCall } from 'zhin.js';
import {
  createRssConsoleRpc,
  getRssSeen,
  getRssSubs,
  resolveRssConfig,
  rssRuntimeToken,
  type RssRuntime,
} from '../src/index.js';
import { createInMemoryRssDb } from '../src/db-store.js';
import { createRssHealthBook } from '../src/runtime.js';
import { healthErrorText } from '../src/poll.js';
import { decodeTaskTarget } from 'zhin.js/plugin-runtime';
import RssPage, { meta } from '../pages/index/index.js';

function createCall(runtime?: RssRuntime): PluginConsoleRpcCall {
  return {
    signal: new AbortController().signal,
    runtime: runtime
      ? ({
          owner: 'root/rss',
          generation: 1,
          operator: true,
          project: () => undefined,
          use: (token: unknown) => (token === rssRuntimeToken ? runtime : undefined),
        } as unknown as NonNullable<PluginConsoleRpcCall['runtime']>)
      : undefined,
  };
}

describe('RSS Console RPC & Declarative Page', () => {
  it('exposes status, poll-now, and clean-seen in createRssConsoleRpc and redacts URL credentials', async () => {
    const db = createInMemoryRssDb();
    const subs = getRssSubs(db)!;
    await subs.insert({
      url: 'https://user:secret@example.com/feed.xml',
      feed_title: 'Example Feed',
      adapter_name: 'sandbox',
      endpoint_id: 'bot-1',
      channel_type: 'group',
      channel_id: 'g-100',
      creator_name: 'Alice',
      created_at: '2026-01-01T00:00:00.000Z',
    });

    const seen = getRssSeen(db)!;
    await seen.insert({
      feed_url: 'https://example.com/feed.xml',
      item_guid: 'old-guid',
      item_title: 'Old Item',
      seen_at: '2020-01-01T00:00:00.000Z',
    });

    const runtime: RssRuntime = {
      db,
      config: resolveRssConfig({ pollCron: '0 */10 * * * *', maxItems: 8, timeout: 12000 }),
      outbound: null,
    };

    const rpc = createRssConsoleRpc();
    expect([...rpc.methods.keys()]).toEqual([
      'status',
      'add-subscription',
      'remove-subscription',
      'update-subscription',
      'check-subscription',
      'poll-now',
      'clean-seen',
    ]);
    const statusMethod = rpc.methods.get('status')!;
    expect(statusMethod.page).toBe('index');
    expect(statusMethod.requiredPermissions).toEqual(['rss:read']);

    const status = (await statusMethod.handler({}, createCall(runtime))) as Record<string, unknown>;
    expect(status).toEqual({
      subscriptionCount: 1,
      failedCount: 0,
      adminSubscriptions: [],
      pollCron: '0 */10 * * * *',
      maxItemsPerPoll: 8,
      fetchTimeoutMs: 12000,
      subscriptions: [
        {
          id: '1',
          feedTitle: 'Example Feed',
          url: 'https://example.com/feed.xml',
          adapterName: 'sandbox',
          endpointId: 'bot-1',
          channelType: 'group',
          channelId: 'g-100',
          creatorName: 'Alice',
          createdAt: '2026-01-01T00:00:00.000Z',
          conversation: 'group:g-100',
          health: 'pending',
          lastCheckAt: '',
          latestTitle: '',
          latestLink: '',
          lastError: '',
        },
      ],
    });

    const cleanSeenMethod = rpc.methods.get('clean-seen')!;
    expect(rpc.methods.get('cleanSeen')).toBe(cleanSeenMethod);
    expect(cleanSeenMethod.page).toBe('index');
    expect(cleanSeenMethod.requiredPermissions).toEqual(['rss:write']);
    const cleanRes = (await cleanSeenMethod.handler({}, createCall(runtime))) as {
      ok: boolean;
      cleanedAt: number;
    };
    expect(cleanRes.ok).toBe(true);
    expect(typeof cleanRes.cleanedAt).toBe('number');
    expect(await seen.select()).toHaveLength(0);

    // Clear subscriptions before poll-now so no network call is needed
    await subs.delete().where({ url: 'https://user:secret@example.com/feed.xml' });
    const pollNowMethod = rpc.methods.get('poll-now')!;
    expect(rpc.methods.get('pollNow')).toBe(pollNowMethod);
    expect(pollNowMethod.page).toBe('index');
    expect(pollNowMethod.requiredPermissions).toEqual(['rss:write']);
    const pollRes = (await pollNowMethod.handler({}, createCall(runtime))) as {
      ok: boolean;
      polledAt: number;
    };
    expect(pollRes.ok).toBe(true);
    expect(typeof pollRes.polledAt).toBe('number');
  });

  it('throws PluginConsoleRpcError when runtime is missing', async () => {
    const rpc = createRssConsoleRpc();
    const statusMethod = rpc.methods.get('status')!;
    await expect(statusMethod.handler({}, createCall())).rejects.toBeInstanceOf(PluginConsoleRpcError);
  });

  it('exports page meta and declarative page component', () => {
    expect(meta).toMatchObject({
      title: 'RSS 订阅',
      titleI18n: { en: 'RSS Subscriptions' },
      icon: 'Rss',
      order: 52,
      requiredPermissions: ['rss:read'],
    });
    expect(typeof RssPage).toBe('function');
  });

  it('adds a subscription to the conversation chosen in the picker, with an exact target (#1250)', async () => {
    const db = createInMemoryRssDb();
    const runtime: RssRuntime = { db, config: resolveRssConfig({}), outbound: null };
    const loadFeed = async () => ({ title: 'Feed A', items: [{ title: 'Old post', link: 'https://example.com/1', date: '', summary: '', guid: 'g1' }] });
    const add = createRssConsoleRpc(undefined, { loadFeed }).methods.get('addSubscription')!;
    const conversation = {
      endpoint: { adapter: 'sandbox', id: 'root/sandbox\u0000zhin.adapter\u0000sandbox~sandbox-bot' },
      kind: 'group',
      id: 'g-200',
    };
    const result = await add.handler({ url: 'https://example.com/a.xml', title: 'A', conversation: JSON.stringify(conversation) }, createCall(runtime)) as Record<string, unknown>;
    expect(result).toMatchObject({ ok: true, conversation });

    const [row] = await getRssSubs(db)!.select();
    expect(row).toMatchObject({ channel_type: 'group', channel_id: 'g-200', creator_name: 'Console' });
    expect(decodeTaskTarget(JSON.parse(String(row!.target_json)) as Record<string, unknown>)).toEqual(conversation);

    const status = await createRssConsoleRpc().methods.get('status')!.handler({}, createCall(runtime)) as { subscriptions: Record<string, unknown>[] };
    expect(status.subscriptions[0]!.conversation).toEqual(conversation);

    await expect(add.handler({ url: 'https://example.com/a.xml', conversation }, createCall(runtime)))
      .rejects.toMatchObject({ code: 'conflict' });
    await expect(add.handler({ url: 'https://example.com/b.xml', conversation: { ...conversation, threadId: 't-1' } }, createCall(runtime)))
      .rejects.toMatchObject({ code: 'invalid_input' });
    await expect(add.handler({ url: 'https://example.com/b.xml', conversation: '{oops' }, createCall(runtime)))
      .rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('the page picks the destination with the conversation picker in a modal dialog', () => {
    const spec = (RssPage as unknown as { spec: {
      actions: readonly { name: string; modal?: boolean; display?: string; fields?: readonly { key: string; type?: string; required?: boolean }[] }[];
      sections: readonly { id?: string; rowActions?: readonly { name: string; idParamKey?: string }[]; columns?: readonly { key: string; type?: string }[] }[];
    } }).spec;
    const addSub = spec.actions.find(action => action.name === 'addSubscription')!;
    expect(addSub.modal).toBe(true);
    expect(addSub.display).toBe('dialog');
    const fields = addSub.fields!;
    expect(fields.map(field => field.key)).toEqual(['url', 'title', 'conversation']);
    expect(fields.find(field => field.key === 'conversation')).toMatchObject({ type: 'conversation', required: true });
    // Unsubscribing by URL removed every conversation's subscription to that feed; rows unsubscribe one at a time.
    expect(spec.actions.find(action => action.name === 'removeSubscription')).toBeUndefined();
    const subSection = spec.sections.find(section => section.id === 'subscriptions')!;
    expect(subSection.rowActions?.find(action => action.name === 'removeSubscription')).toMatchObject({ idParamKey: 'id' });
    const columns = subSection.columns!;
    expect(columns.find(column => column.key === 'conversation')?.type).toBe('conversation');
  });
});

describe('RSS Console management (edit, check, health, baseline)', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const conversation = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g-1' };
  const other = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g-2' };
  const items = [{ title: 'Newest', link: 'https://example.com/2', date: '', summary: '', guid: 'n2' }, { title: 'Older', link: 'https://example.com/1', date: '', summary: '', guid: 'n1' }];

  function setup(loadFeed: (url: string) => Promise<{ title: string; items: typeof items }> = async () => ({ title: 'Blog', items })) {
    const db = createInMemoryRssDb();
    const runtime: RssRuntime = { db, config: resolveRssConfig({ maxPerGroup: 2 }), outbound: null, health: createRssHealthBook() };
    const rpc = createRssConsoleRpc(undefined, { loadFeed });
    const run = (name: string, input: Record<string, unknown> = {}) => rpc.methods.get(name)!.handler(input, createCall(runtime)) as Promise<Record<string, unknown>>;
    return { db, runtime, run };
  }

  it('reads the feed before subscribing: names it, sets the baseline, and refuses a broken address', async () => {
    const { db, run } = setup();
    const added = await run('addSubscription', { url: 'https://example.com/feed', conversation: JSON.stringify(conversation) });
    expect(added).toMatchObject({ ok: true, title: 'Blog' });
    // Today's items are marked seen, so the next poll does not flood the conversation with them.
    expect((await getRssSeen(db)!.select()).map(row => row.item_guid).sort()).toEqual(['n1', 'n2']);
    const status = await run('status') as { subscriptions: Record<string, unknown>[] };
    expect(status.subscriptions[0]).toMatchObject({ health: 'ok', latestTitle: 'Newest', latestLink: 'https://example.com/2' });

    const broken = setup(async () => { throw new Error('getaddrinfo ENOTFOUND user:pw@nowhere.test'); });
    await expect(broken.run('addSubscription', { url: 'https://nowhere.test/feed', conversation }))
      .rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('无法读取这个订阅源') });
    expect(await getRssSubs(broken.db)!.select()).toHaveLength(0);
  });

  it('keeps the per-conversation limit of the chat command', async () => {
    const { run } = setup();
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    await run('addSubscription', { url: 'https://example.com/b', conversation });
    await expect(run('addSubscription', { url: 'https://example.com/c', conversation })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('renames a subscription and moves it to another conversation, refusing a duplicate there', async () => {
    const { db, run } = setup();
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    await run('addSubscription', { url: 'https://example.com/a', conversation: other });
    const [first] = await getRssSubs(db)!.select().where({ channel_id: 'g-1' });
    const id = String(first!.id);

    // The legacy text address left unchanged keeps the destination.
    await run('updateSubscription', { id, feedTitle: '改名', conversation: 'group:g-1' });
    expect((await getRssSubs(db)!.select().where({ id }))[0]).toMatchObject({ feed_title: '改名', channel_id: 'g-1' });

    await expect(run('updateSubscription', { id, feedTitle: '改名', conversation: JSON.stringify(other) })).rejects.toMatchObject({ code: 'conflict' });
    const third = { ...other, id: 'g-3' };
    await run('updateSubscription', { id, feedTitle: '改名', conversation: JSON.stringify(third) });
    const [moved] = await getRssSubs(db)!.select().where({ id });
    expect(moved).toMatchObject({ channel_id: 'g-3' });
    expect(decodeTaskTarget(JSON.parse(String(moved!.target_json)) as Record<string, unknown>)).toEqual(third);
    await expect(run('updateSubscription', { id, feedTitle: ' ' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(run('updateSubscription', { id: '999', feedTitle: 'x' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('reports a failing feed with its error and never shows URL credentials', async () => {
    const { db, runtime, run } = setup();
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    expect((await getRssSubs(db)!.select())).toHaveLength(1);
    // A poll records the outcome per feed URL; a failed fetch keeps the last known newest post.
    runtime.health!.feeds.set('https://example.com/a', { checkedAt: Date.now(), error: 'HTTP 500' });
    const status = await run('status') as { failedCount: number; subscriptions: Record<string, unknown>[] };
    expect(status.failedCount).toBe(1);
    expect(status.subscriptions[0]).toMatchObject({ health: 'failed', lastError: 'HTTP 500' });
    await expect(run('checkSubscription', {})).rejects.toMatchObject({ code: 'invalid_input' });
    expect(healthErrorText(new Error('fetch https://user:secret@host.test/feed failed'))).toBe('fetch https://host.test/feed failed');
  });

  it('records fetch and delivery outcomes during checks, and checks one subscription on demand', async () => {
    const { db, runtime, run } = setup();
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    const id = String((await getRssSubs(db)!.select())[0]!.id);
    const fetch = vi.spyOn(feeds, 'fetchFeed').mockResolvedValue({ title: 'Blog', items: [
      { title: 'Brand new', link: 'https://example.com/3', date: '', summary: '', guid: 'n3' }, ...items,
    ] });
    // A push that fails marks this subscription as undelivered.
    const failing = { ...runtime, outbound: async () => { throw new Error('endpoint offline'); } } as RssRuntime;
    const checked = await createRssConsoleRpc(undefined, {}).methods.get('checkSubscription')!.handler({ id }, createCall(failing)) as Record<string, unknown>;
    expect(checked).toMatchObject({ ok: true, totalNew: 1, pushed: 0 });
    let status = await run('status') as { subscriptions: Record<string, unknown>[] };
    expect(status.subscriptions[0]).toMatchObject({ health: 'undelivered', lastError: 'endpoint offline', latestTitle: 'Brand new' });

    // A failed fetch is reported and keeps the newest post it knew.
    fetch.mockRejectedValue(new Error('HTTP 503'));
    await expect(run('checkSubscription', { id })).rejects.toMatchObject({ message: expect.stringContaining('HTTP 503') });
    status = await run('status') as { subscriptions: Record<string, unknown>[] };
    expect(status.subscriptions[0]).toMatchObject({ health: 'failed', lastError: 'HTTP 503', latestTitle: 'Brand new' });
  });

  it('does not re-baseline a feed others follow, and refuses an unreadable or legacy destination change', async () => {
    let listed = items;
    const { db, runtime, run } = setup(async () => ({ title: 'Blog', items: listed }));
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    // A post published after the last poll must still reach the first conversation.
    listed = [{ title: 'Fresh', link: 'https://example.com/3', date: '', summary: '', guid: 'n3' }, ...items];
    await run('addSubscription', { url: 'https://example.com/a', conversation: other });
    expect((await getRssSeen(db)!.select()).map(row => row.item_guid).sort()).toEqual(['n1', 'n2']);

    const [first] = await getRssSubs(db)!.select().where({ channel_id: 'g-1' });
    await expect(run('updateSubscription', { id: String(first!.id), feedTitle: 'x', conversation: 'not a conversation' }))
      .rejects.toMatchObject({ code: 'invalid_input' });

    await getRssSubs(db)!.insert({ url: 'https://example.com/legacy', feed_title: 'Old', adapter_name: 'sandbox', endpoint_id: 'bot',
      channel_type: 'group', channel_id: 'g-9', creator_id: 'x', creator_name: 'x', created_at: new Date().toISOString() });
    const [legacy] = await getRssSubs(db)!.select().where({ channel_id: 'g-9' });
    await expect(run('updateSubscription', { id: String(legacy!.id), feedTitle: 'x', conversation: JSON.stringify({ ...other, id: 'g-4' }) }))
      .rejects.toMatchObject({ code: 'conflict' });
    // Renaming in place still works.
    await run('updateSubscription', { id: String(legacy!.id), feedTitle: 'Renamed', conversation: 'group:g-9' });
    expect((await getRssSubs(db)!.select().where({ id: String(legacy!.id) }))[0]).toMatchObject({ feed_title: 'Renamed', channel_id: 'g-9' });

    // Unsubscribing forgets the health of the row and of a feed nobody follows any more.
    runtime.health!.deliveries.set(String(legacy!.id), { at: Date.now(), error: 'x' });
    runtime.health!.feeds.set('https://example.com/legacy', { checkedAt: Date.now(), error: 'x' });
    await run('removeSubscription', { id: String(legacy!.id) });
    expect(runtime.health!.deliveries.has(String(legacy!.id))).toBe(false);
    expect(runtime.health!.feeds.has('https://example.com/legacy')).toBe(false);
    expect(runtime.health!.feeds.has('https://example.com/a')).toBe(true);
  });

  it('pushes new posts once when a check now races the scheduled poll', async () => {
    const { db, runtime, run } = setup();
    await run('addSubscription', { url: 'https://example.com/a', conversation });
    const id = String((await getRssSubs(db)!.select())[0]!.id);
    vi.spyOn(feeds, 'fetchFeed').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      return { title: 'Blog', items: [{ title: 'Brand new', link: 'https://example.com/3', date: '', summary: '', guid: 'n3' }, ...items] };
    });
    // A slow database: both checks would read the seen table before either marks the new post.
    const seen = getRssSeen(db)!;
    const select = seen.select.bind(seen);
    seen.select = ((...args: Parameters<typeof select>) => {
      const query = select(...args);
      const where = query.where.bind(query);
      return Object.assign(query, { where: async (...w: Parameters<typeof where>) => { const rows = await where(...w); await new Promise(resolve => setTimeout(resolve, 20)); return rows; } });
    }) as typeof seen.select;
    let sent = 0;
    const counting = { ...runtime, outbound: async () => { sent += 1; } } as RssRuntime;
    const rpc = createRssConsoleRpc(undefined, {});
    await Promise.all([
      rpc.methods.get('checkSubscription')!.handler({ id }, createCall(counting)),
      rpc.methods.get('pollNow')!.handler({}, createCall(counting)),
    ]);
    expect(sent).toBe(1);
  });

  it('lists administrator subscriptions read-only', async () => {
    const db = createInMemoryRssDb();
    const runtime: RssRuntime = { db, config: resolveRssConfig({}), outbound: null };
    const administrator = { read: async () => ({ revision: 'r', receipts: [], tasks: [{
      id: 't1', ownership: 'administrator' as const, title: 'x', target: conversation as never, state: 'paused' as const,
      createdAt: 1, lastRunAt: Date.UTC(2026, 0, 1), parameters: { url: 'https://u:p@example.com/feed' }, actions: [],
    }] }) };
    const status = await createRssConsoleRpc(undefined, { administrator }).methods.get('status')!.handler({}, createCall(runtime)) as { adminSubscriptions: unknown[] };
    expect(status.adminSubscriptions).toEqual([{ id: 't1', url: 'https://example.com/feed', conversation, state: 'paused', lastRunAt: '2026-01-01T00:00:00.000Z', detail: '' }]);
  });
});

import { literalText } from './literal-text.js';
import { encodeStorageIdentity } from 'zhin.js/plugin-runtime';
import { projectLocaleToken } from 'zhin.js/i18n';
import Parser from 'rss-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';

// In production fetchPublic connects through a pinned socket (`requestPinned`, covered by
// public-fetch.test.ts); here each checked hop goes to the stubbed global fetch instead.
vi.mock('../src/public-fetch.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/public-fetch.js')>();
  const viaGlobalFetch: import('../src/public-fetch.js').PinnedRequest = (url, _address, init, signal) =>
    fetch(url.href, { method: init.method, headers: init.headers, redirect: 'manual', signal });
  return {
    ...actual,
    fetchPublic: (input: string, options: import('../src/public-fetch.js').PublicFetchOptions = {}) =>
      actual.fetchPublic(input, { request: viaGlobalFetch, ...options }),
  };
});

import plugin from '../plugin.ts';
import addCommand from '../commands/rss-add/[url]/index.ts';
import listCommand from '../commands/rss-list/index.ts';
import removeCommand from '../commands/rss-remove/[url]/index.ts';
import checkCommand from '../commands/rss-check/[[url]]/index.ts';
import { outboundHostToken } from 'zhin.js';
import { CHANNEL_REQUIRED_MESSAGE, UNSUPPORTED_ADDRESS_MESSAGE, extractChannelInfo, subscriptionScope } from '../src/channel.js';
import { createInMemoryRssDb, getRssSubs } from '../src/db-store.js';
import { resolveRssConfig } from '../src/feed.js';
import { checkSubscriptions } from '../src/poll.js';
import { rssRuntimeToken, type RssRuntime } from '../src/runtime.js';
import { rssMessage } from './message-fixture.js';

const url = 'https://example.com/feed.xml';

function createRuntime(): RssRuntime {
  return { db: createInMemoryRssDb(), config: resolveRssConfig({}), outbound: null };
}

function context(runtime: RssRuntime, input: unknown) {
  return {
    owner: {} as never,
    generation: 4,
    locale: 'zh-CN' as const,
    formatCommand: (path: string) => path,
    config: {},
    args: [],
    params: { url },
    input: input as ReturnType<typeof rssMessage>,
    use: (token: unknown) => {
      if (token === rssRuntimeToken) return runtime;
      throw new Error('unexpected token');
    },
  };
}

// fetchFeed downloads through the public-address policy, then parses the body: stub DNS and transport.
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }] }));

function mockFeed(guid: string) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('<rss/>'));
  return vi.spyOn(Parser.prototype, 'parseString').mockResolvedValue({
    title: 'Example',
    items: [{ title: 'Update', guid, link: `${url}#${guid}` }],
  });
}

afterEach(() => vi.restoreAllMocks());

describe('RSS canonical conversation addresses', () => {
  it.each(['private', 'group', 'channel'] as const)('extracts %s from public Message fields', (kind) => {
    const input = {
      ...rssMessage('8596238', kind, 'destination'),
      metadata: {
        adapter: 'wrong-adapter', endpoint: 'wrong-bot', channelType: 'private',
        channelId: 'wrong-conversation', senderId: 'wrong-sender', senderName: 'wrong-name',
      },
    };
    expect(extractChannelInfo(input)).toEqual({
      target: input.conversation,
      adapterName: 'icqq', endpointKey: input.conversation.endpoint.id, channelType: kind,
      channelId: 'destination', senderId: '1659488338', senderName: '归雨',
    });
  });

  it('does not depend on capability identity formatting or require a sender', () => {
    const input = rssMessage();
    expect(extractChannelInfo({
      ...input,
      sender: undefined,
      conversation: { ...input.conversation, endpoint: { id: 'opaque-identity', adapter: 'owner' } },
    })).toMatchObject({ adapterName: 'owner', endpointKey: 'opaque-identity', senderId: '', senderName: '' });
  });

  it('accepts addresses with absent optional parent and thread fields', () => {
    const input = rssMessage();
    expect(extractChannelInfo({
      ...input,
      conversation: { ...input.conversation, parent: undefined, threadId: undefined },
    })).toEqual(extractChannelInfo(input));
  });

  describe.each([
    { threadId: 'topic-a' },
    { parent: { kind: 'channel', id: 'guild-a' } },
    { parent: { kind: 'channel', id: 'guild-a' }, threadId: 'topic-a' },
  ])('rejects unsupported routing fields %j', (routing) => {
    const message = rssMessage('bot-a', 'channel', 'base-channel');
    const input = { ...message, conversation: { ...message.conversation, ...routing } };

    it('never drops routing fields when extracting the destination', () => {
      expect(extractChannelInfo(input)).toBeNull();
    });

    it.each([addCommand, listCommand, removeCommand, checkCommand])(
      'does not act on the base channel subscription', async (command) => {
        const runtime = createRuntime();
        const parse = mockFeed('initial');
        const Subs = getRssSubs(runtime.db)!;
        await Subs.insert({
          url, adapter_name: 'icqq', endpoint_id: 'bot-a', channel_type: 'channel', channel_id: 'base-channel',
        });
        const existing = await Subs.select();
        expect(await command.execute(context(runtime, input))).toBe(UNSUPPORTED_ADDRESS_MESSAGE);
        expect(await Subs.select()).toEqual(existing);
        expect(parse).not.toHaveBeenCalled();
      },
    );
  });

  it.each([
    undefined, null, 'message', [], {},
    { ...rssMessage(), conversation: { ...rssMessage().conversation, endpoint: undefined } },
    { ...rssMessage(), conversation: { ...rssMessage().conversation, endpoint: {} } },
    { ...rssMessage(), conversation: { ...rssMessage().conversation, endpoint: { adapter: 'icqq' } } },
    { ...rssMessage(), conversation: { ...rssMessage().conversation, endpoint: { adapter: 'icqq', id: ' ' } } },
    { ...rssMessage(), conversation: { ...rssMessage().conversation, endpoint: { adapter: 'icqq', id: 8596238 } } },
    { ...rssMessage(), conversation: { kind: 'private', id: {} } },
    { ...rssMessage(), conversation: { kind: 'private', id: '' } },
    { ...rssMessage(), conversation: { kind: 'global', id: 'room' } },
    { ...rssMessage(), sender: '1659488338' },
    { ...rssMessage(), sender: { id: {} } },
    { metadata: { adapter: 'icqq', endpoint: '8596238', channelId: 'room' } },
  ])('rejects incomplete or non-IM input %#', (input) => {
    expect(extractChannelInfo(input)).toBeNull();
  });

  it.each([addCommand, listCommand, removeCommand, checkCommand])(
    'rejects context-free calls before reading or writing any global subscription', async (command) => {
      const runtime = createRuntime();
      const parse = mockFeed('initial');
      const Subs = getRssSubs(runtime.db)!;
      await Subs.insert({
        url, adapter_name: 'smoke', endpoint_id: 'local', channel_type: 'private', channel_id: 'global',
      });
      const existing = await Subs.select();
      expect(await command.execute(context(runtime, undefined))).toBe(CHANNEL_REQUIRED_MESSAGE);
      expect(await Subs.select()).toEqual(existing);
      expect(parse).not.toHaveBeenCalled();
    },
  );

  it.each(['private', 'group', 'channel'] as const)(
    'isolates add, list, check and remove for two bots in the same %s conversation', async (kind) => {
      mockFeed('initial');
      const runtime = createRuntime();
      const config = { ...runtime.config, maxPerGroup: 1 };
      const first = { ...context(runtime, rssMessage('bot-a', kind, 'same-room')), config };
      const second = { ...context(runtime, rssMessage('bot-b', kind, 'same-room')), config };
      expect(literalText(await addCommand.execute(first))).toContain('订阅成功');
      expect(literalText(await listCommand.execute(second))).toContain('没有订阅');
      expect(literalText(await checkCommand.execute(second))).toContain('未订阅');
      expect(literalText(await removeCommand.execute(second))).toBe('未找到该订阅');
      expect(literalText(await addCommand.execute(second))).toContain('订阅成功');
      expect(literalText(await addCommand.execute(first))).toContain('无需重复添加');
      expect(await addCommand.execute({ ...first, params: { url: 'https://example.com/second.xml' } }))
        .toContain('订阅数已达上限 (1)');
      const Subs = getRssSubs(runtime.db)!;
      expect((await Subs.select()).map((row) => ({
        endpoint: row.endpoint_id, kind: row.channel_type, id: row.channel_id,
        creator: row.creator_id, name: row.creator_name,
      }))).toEqual([
        { endpoint: encodeStorageIdentity(rssMessage('bot-a').conversation.endpoint.id), kind, id: 'same-room', creator: '1659488338', name: '归雨' },
        { endpoint: encodeStorageIdentity(rssMessage('bot-b').conversation.endpoint.id), kind, id: 'same-room', creator: '1659488338', name: '归雨' },
      ]);
      expect(literalText(await removeCommand.execute(first))).toContain('已取消订阅');
      expect(literalText(await listCommand.execute(first))).toContain('没有订阅');
      expect(literalText(await listCommand.execute(second))).toContain('Example');
    },
  );

  it('delivers restored canonical captures exactly and never falls back through a reused alias', async () => {
    mockFeed('canonical-item');
    const send = vi.fn(), sendTarget = vi.fn(async () => { throw new Error('exact account offline'); });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let runtime: RssRuntime | undefined;
    await plugin.setup!({ config: { get: () => ({}) }, resources: {
      has: (token: unknown) => token === outboundHostToken,
      use: (token: unknown) => token === projectLocaleToken ? 'zh-CN' : ({ send, sendTarget }),
      provide: (token: unknown, value: RssRuntime) => { if (token === rssRuntimeToken) runtime = value; },
    }, lifecycle: { add: () => undefined }, isEnabledFor: () => true } as never);
    const scene = rssMessage('same-alias').conversation;
    const first = { ...scene, endpoint: { ...scene.endpoint, id: 'canonical\0first' } };
    const second = { ...scene, endpoint: { ...scene.endpoint, id: 'canonical\0second' } };
    const rows = [first, second].map(conversation => ({ url,
      ...subscriptionScope(extractChannelInfo({ conversation })!),
    }));
    const Subs = getRssSubs(runtime!.db)!;
    for (const row of JSON.parse(JSON.stringify(rows))) await Subs.insert(row);
    await Subs.insert({ ...rows[0], target_json: '{invalid-json' });
    const before = await Subs.select();
    expect((await checkSubscriptions(runtime!, { urls: [url] })).pushed).toBe(0);
    expect(sendTarget.mock.calls.map(([target]) => target)).toEqual([first, second]);
    expect(send).not.toHaveBeenCalled(); expect(warning).toHaveBeenCalledTimes(3);
    expect(await Subs.select()).toEqual(before);
  });

  it('counts only successful sends and preserves exact addresses through OutboundHost', async () => {
    mockFeed('new-item');
    const send = vi.fn(), sendTarget = vi.fn(async (target: ReturnType<typeof rssMessage>['conversation']) => {
      if (target.endpoint.id === rssMessage('bot-a').conversation.endpoint.id) throw new Error('offline');
      return null; // Successful transports may not supply a platform message id.
    });
    let runtime: RssRuntime | undefined;
    await plugin.setup!({
      config: { get: () => ({}) },
      resources: {
        has: (token: unknown) => token === outboundHostToken,
        use: (token: unknown) => token === projectLocaleToken ? 'zh-CN' : ({ send, sendTarget }),
        provide: (token: unknown, value: RssRuntime) => {
          if (token === rssRuntimeToken) runtime = value;
        },
      },
      lifecycle: { add: () => undefined },
      isEnabledFor: () => true,
    } as never);
    expect(runtime).toBeDefined();
    const Subs = getRssSubs(runtime!.db)!;
    for (const [endpoint, kind, id] of [
      ['bot-a', 'private', 'user'], ['bot-b', 'group', 'group'], ['bot-b', 'channel', 'channel'],
    ]) {
      await Subs.insert({ url, ...subscriptionScope(extractChannelInfo(rssMessage(endpoint, kind as 'private' | 'group' | 'channel', id))!), ...(kind === 'group' ? { locale: 'en' } : {}) });
    }
    // Old/incomplete rows must never be routed by guessing the bot from the adapter.
    await Subs.insert({ url, adapter_name: 'icqq', channel_type: 'private', channel_id: 'old-target' });
    await Subs.insert({ url, adapter_name: 'icqq', endpoint_id: 'bot-b', channel_type: 'invalid', channel_id: 'bad-kind' });
    await Subs.insert({ url, adapter_name: {}, endpoint_id: 'bot-b', channel_type: 'private', channel_id: 'bad-adapter' });
    const result = await checkSubscriptions(runtime!, { urls: [url] });
    expect(result.pushed).toBe(2);
    expect(send).not.toHaveBeenCalled();
    expect(sendTarget.mock.calls.map(([target]) => target)).toEqual([
      rssMessage('bot-a', 'private', 'user').conversation,
      rssMessage('bot-b', 'group', 'group').conversation,
      rssMessage('bot-b', 'channel', 'channel').conversation,
    ]);
    expect(sendTarget.mock.calls.map(call => call[2])).toEqual([{ locale: 'zh-CN' }, { locale: 'en' }, { locale: 'zh-CN' }]);
  });

  it('skips pushes to conversations where rss is switched off (ADR 0055)', async () => {
    mockFeed('conversation-switch');
    const sendTarget = vi.fn(async () => null);
    const checked: unknown[] = [];
    let runtime: RssRuntime | undefined;
    await plugin.setup!({
      config: { get: () => ({}) },
      resources: {
        has: (token: unknown) => token === outboundHostToken,
        use: (token: unknown) => token === projectLocaleToken ? 'zh-CN' : ({ send: vi.fn(), sendTarget }),
        provide: (token: unknown, value: RssRuntime) => { if (token === rssRuntimeToken) runtime = value; },
      },
      lifecycle: { add: () => undefined },
      isEnabledFor: (target: { conversation: { id: string } }) => { checked.push(target); return target.conversation.id !== 'off'; },
    } as never);
    const Subs = getRssSubs(runtime!.db)!;
    for (const id of ['off', 'on']) await Subs.insert({ url, ...subscriptionScope(extractChannelInfo(rssMessage('bot-b', 'group', id))!) });
    await checkSubscriptions(runtime!, { urls: [url] });
    expect(sendTarget.mock.calls.map(([target]) => (target as { id: string }).id)).toEqual(['on']);
    expect(checked).toHaveLength(2);
  });
});

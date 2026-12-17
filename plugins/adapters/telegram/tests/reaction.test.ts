import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { telegramDeliveryFixture, telegramFixture } from './fixture.js';
import { createHttpHost } from '@zhin.js/host-http/node';
import { resolveTelegramConfig } from '../src/protocol.js';
import type { TelegramFetch } from '../src/telegram-client.js';
import { TelegramOwnReactions, telegramReactionNotices, telegramReactionValue, toTelegramReactionEmoji } from '../src/reaction.js';

const group = { id: -100, type: 'supergroup' as const, title: 'G' };

describe('Telegram reactions', () => {
  it('sends the platform form and shows the usual emoji form', () => {
    expect(toTelegramReactionEmoji('❤️')).toBe('❤');
    expect(telegramReactionValue({ type: 'emoji', emoji: '❤' })).toBe('❤️');
    expect(telegramReactionValue({ type: 'emoji', emoji: '👍' })).toBe('👍');
    expect(telegramReactionValue({ type: 'custom_emoji', custom_emoji_id: '5' })).toBe('custom_emoji:5');
    expect(telegramReactionValue({ type: 'paid' })).toBe('⭐');
  });

  it('splits one message_reaction update into removals and additions', () => {
    const notices = telegramReactionNotices({
      chat: group, message_id: 7, user: { id: 1, first_name: 'Ann' } as never, date: 1700000000,
      old_reaction: [{ type: 'emoji', emoji: '👍' }], new_reaction: [{ type: 'emoji', emoji: '❤' }],
    }, { endpointId: 'bot', updateId: 42, sceneType: 'group' });
    expect(notices.map((notice) => [notice.reaction, notice.operation])).toEqual([['👍', 'removed'], ['❤️', 'added']]);
    expect(notices[0]).toMatchObject({
      id: 'telegram:reaction:42:0', name: 'notice.group.emoji_reaction', conversation: { kind: 'group', id: '-100' },
      actor: { id: '1', name: 'Ann' }, messageId: '7', timestamp: 1700000000000, endpointId: 'bot',
    });
  });

  it('sets and clears the Bot\'s reaction with setMessageReaction', async () => {
    const bodies: unknown[] = [];
    const fetch: TelegramFetch = async (url, init) => {
      if (url.endsWith('/setMessageReaction')) bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true, result: true }), { headers: { 'content-type': 'application/json' } });
    };
    const bot = await telegramDeliveryFixture({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'telegram'),
      config: resolveTelegramConfig({ id: 'synthetic', token: 'synthetic-token', polling: false, webhook: { domain: 'https://synthetic.invalid', secretToken: 'synthetic' } }), fetch,
    });
    try {
      const message = { conversation: { endpoint: { adapter: 'telegram', id: bot.canonicalId }, kind: 'group' as const, id: '-100' }, id: '7' };
      const control = bot.index.control(bot.canonicalId, 'reaction');
      await expect(control.addReaction!({ message, emoji: '❤️' })).resolves.toBe('❤');
      await control.removeReaction!({ message, reactionId: '❤' });
      expect(bodies).toEqual([
        { chat_id: '-100', message_id: 7, reaction: [{ type: 'emoji', emoji: '❤' }] },
        { chat_id: '-100', message_id: 7, reaction: [] },
      ]);
    } finally { await bot.stop(); }
  });
});

describe('TelegramOwnReactions', () => {
  it('returns the reaction a new one replaces, and forgets a taken-back one', () => {
    const own = new TelegramOwnReactions();
    expect(own.set('-100', '7', '👍')).toBeUndefined();
    expect(own.set('-100', '7', '❤')).toBe('👍');
    expect(own.set('-100', '8', '👍')).toBeUndefined();
    expect(own.take('-100', '7')).toBe('❤');
    expect(own.take('-100', '7')).toBeUndefined();
    expect(own.set('-100', '7', '🔥')).toBeUndefined();
  });

  it('stays bounded', () => {
    const own = new TelegramOwnReactions();
    for (let index = 0; index < 2100; index += 1) own.set('1', String(index), '👍');
    expect(own.set('1', '0', '❤')).toBeUndefined();
    expect(own.set('1', '2099', '❤')).toBe('👍');
  });
});

describe('the Bot\'s own replaced reaction', () => {
  it('is reported as removed with the Bot as actor, when a new one replaces it or the message is cleared', async () => {
    const notices: Array<Record<string, unknown>> = [];
    const http = createHttpHost({ port: 0 });
    const fetch: TelegramFetch = async (url) => {
      if (url.endsWith('/getUpdates')) return new Promise(() => {});
      const result = url.endsWith('/getMe') ? { id: 99, is_bot: true, first_name: 'bot', username: 'bot' } : true;
      return new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });
    };
    const bot = await telegramFixture({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'telegram'),
      config: resolveTelegramConfig({ id: 'synthetic', token: 'synthetic-token', polling: false, webhook: { domain: 'https://synthetic.invalid', secretToken: 'synthetic' } }),
      fetch, http,
    }, undefined, { receiveNotice: (payload) => { notices.push(payload as Record<string, unknown>); } });
    await bot.start(); bot.open();
    try {
      const message = { conversation: { endpoint: { adapter: 'telegram', id: bot.canonicalId }, kind: 'group' as const, id: '-100' }, id: '7' };
      const control = bot.index.control(bot.canonicalId, 'reaction');
      await control.addReaction!({ message, emoji: '👍' });
      expect(notices).toEqual([]);
      await control.addReaction!({ message, emoji: '❤️' });
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ reaction: '👍', operation: 'removed', messageId: '7', actor: { id: '99' }, conversation: { kind: 'group', id: '-100' } });
      expect((notices[0] as { metadata?: { self_id?: string } }).metadata?.self_id).toBe('99');
      await control.removeReaction!({ message, reactionId: '❤' });
      expect(notices[1]).toMatchObject({ reaction: '❤️', operation: 'removed' });
      await control.removeReaction!({ message, reactionId: '❤' });
      expect(notices).toHaveLength(2);
    } finally { await bot.stop(); await http.close(); }
  });
});

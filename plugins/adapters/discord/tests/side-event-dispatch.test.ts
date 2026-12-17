import { getAdapterLogger } from '@zhin.js/logger';
import { receiveDiscordGuildMemberSideEvent, receiveDiscordReactionSideEvent } from '../src/side-event-dispatch.js';
import { normalizeDiscordReaction } from '../src/gateway.js';

it('keeps guild membership without inventing a replyable Discord channel', () => {
  const emit = vi.fn(async (_name: string, _payload: unknown) => undefined);
  receiveDiscordGuildMemberSideEvent(emit, 'bot', 'member_increase', {
    guildId: 'guild', userId: 'member', userName: 'Member',
  }, getAdapterLogger('discord', 'test'));
  expect(emit).toHaveBeenCalledWith('notice.receive', expect.objectContaining({
    name: 'notice.group.member_increase', target: { id: 'member', name: 'Member' },
    metadata: { guildId: 'guild', userId: 'member', userName: 'Member' },
  }));
  expect(emit.mock.calls[0]?.[1]).not.toHaveProperty('conversation');
});

describe('Discord message reactions', () => {
  const logger = getAdapterLogger('discord', 'test');
  const guildMessage = { id: 'm1', channelId: 'c1', guildId: 'g1', channel: { type: 0, isThread: () => false } };

  it('keeps a Unicode emoji and names a custom one name:id', () => {
    expect(normalizeDiscordReaction('added', { emoji: { id: null, name: '👍' }, message: guildMessage }, { id: 'u1', globalName: 'Ann' }))
      .toEqual({ operation: 'added', messageId: 'm1', channelId: 'c1', channelKind: 'channel', guildId: 'g1', userId: 'u1', userName: 'Ann', reaction: '👍' });
    expect(normalizeDiscordReaction('removed', { emoji: { id: '123456789', name: 'blob' }, message: guildMessage }, { id: 'u1' })?.reaction)
      .toBe('blob:123456789');
    expect(normalizeDiscordReaction('added', { emoji: { id: null, name: null }, message: guildMessage }, { id: 'u1' })).toBeNull();
  });

  it('reads a DM reaction on an uncached (partial) channel as private', () => {
    expect(normalizeDiscordReaction('added', { emoji: { name: '🎉' }, message: { id: 'm', channelId: 'dm' } }, { id: 'u' }))
      .toMatchObject({ channelKind: 'private', channelId: 'dm' });
  });

  it('puts a thread reaction under the parent channel, like the thread\'s messages', () => {
    const inbound = normalizeDiscordReaction('added', { emoji: { name: '👀' }, message: {
      id: 'm', channelId: 't1', guildId: 'g1', channel: { type: 11, isThread: () => true, parentId: 'c1' },
    } }, { id: 'u' })!;
    const emit = vi.fn(async (_name: string, _payload: unknown) => undefined);
    receiveDiscordReactionSideEvent(emit, 'bot', inbound, logger);
    expect(emit).toHaveBeenCalledWith('notice.receive', expect.objectContaining({
      name: 'notice.channel.emoji_reaction',
      conversation: { kind: 'channel', id: 'c1', threadId: 't1', parent: { kind: 'channel', id: 'g1' } },
      messageId: 'm', reaction: '👀', operation: 'added', actor: { id: 'u', name: 'u' },
    }));
  });
});

import { mapSatoriReactionNotice } from '../src/protocol.js';

describe('Satori reaction events', () => {
  const body = {
    type: 'reaction-added', sn: 3, timestamp: 1700000000000,
    channel: { id: 'c1', type: 0 }, guild: { id: 'g1' }, user: { id: 'u1', name: 'Ann' },
    message: { id: 'm1' }, emoji: { id: '76', name: '赞' },
  };

  it('maps reaction-added / removed into the message\'s channel', () => {
    expect(mapSatoriReactionNotice(body, 'bot')).toMatchObject({
      name: 'notice.group.emoji_reaction', conversation: { kind: 'group', id: 'c1', parent: { kind: 'channel', id: 'g1' } },
      actor: { id: 'u1', name: 'Ann' }, messageId: 'm1', reaction: '76', operation: 'added', timestamp: 1700000000000,
    });
    expect(mapSatoriReactionNotice({ ...body, type: 'reaction-removed', channel: { id: 'dm', type: 1 } }, 'bot'))
      .toMatchObject({ name: 'notice.friend.emoji_reaction', conversation: { kind: 'private', id: 'dm' }, operation: 'removed' });
  });

  it('names the account\'s own messages by their receipt id', () => {
    expect(mapSatoriReactionNotice(body, 'bot', (channel, id) => `${channel}:${id}`)?.messageId).toBe('c1:m1');
  });

  it('ignores events without an emoji or message', () => {
    expect(mapSatoriReactionNotice({ ...body, emoji: undefined }, 'bot')).toBeUndefined();
    expect(mapSatoriReactionNotice({ ...body, type: 'message-created' }, 'bot')).toBeUndefined();
  });
});

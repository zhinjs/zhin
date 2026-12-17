import { getAdapterLogger } from '@zhin.js/logger';
import { QqSentMessageIds, qqReactionNotice, qqReactionValue } from '../src/reaction.js';
import { receiveQqSideEvent } from '../src/side-event-dispatch.js';
import { parseQqEmoji } from '../src/endpoint.js';

// qq-official-bot MessageReactionNoticeEvent (MESSAGE_REACTION_ADD / REMOVE)
const raw = (overrides: Record<string, unknown> = {}) => ({
  notice_type: 'channel', sub_type: 'add', event_id: 'MESSAGE_REACTION_ADD:abc',
  guild_id: 'G1', channel_id: 'C1', user_id: 'U1', message_id: 'M1', emoji: { type: 1, id: '76' }, ...overrides,
});

describe('QQ guild message reactions', () => {
  it('maps a system face to its QQ face id and an emoji to the character', () => {
    expect(qqReactionValue({ type: 1, id: '76' })).toBe('76');
    expect(qqReactionValue({ type: 2, id: '128077' })).toBe('👍');
    expect(qqReactionValue({ type: 2, id: '👍' })).toBe('👍');
    expect(qqReactionValue({ type: 1, id: '' })).toBeUndefined();
  });

  it('sends both forms back to the platform', () => {
    expect(parseQqEmoji('76')).toEqual({ type: 1, id: '76' });
    expect(parseQqEmoji('👍')).toEqual({ type: 2, id: '128077' });
  });

  it('turns an add / remove into a channel reaction notice under the guild', () => {
    const added = qqReactionNotice(raw(), 'bot');
    expect(added).toMatchObject({
      name: 'notice.channel.emoji_reaction',
      conversation: { kind: 'channel', id: 'C1', parent: { kind: 'channel', id: 'G1' } },
      actor: { id: 'U1' }, messageId: 'M1', reaction: '76', operation: 'added', endpointId: 'bot',
    });
    expect(qqReactionNotice(raw({ sub_type: 'remove', event_id: 'x' }), 'bot')).toMatchObject({ operation: 'removed' });
    expect(qqReactionNotice({ notice_type: 'channel', sub_type: 'increase' }, 'bot')).toBeNull();
  });

  it('names the Bot\'s own messages by their send receipt id', () => {
    const ids = new QqSentMessageIds(2);
    ids.remember('channel-C1:M1');
    ids.remember('group-G:M9');
    expect(ids.resolve('C1', 'M1')).toBe('channel-C1:M1');
    expect(ids.resolve('C1', 'M2')).toBe('M2');
    ids.remember('channel-C1:M2');
    ids.remember('channel-C1:M3');
    expect(ids.resolve('C1', 'M1')).toBe('M1');
    expect(qqReactionNotice(raw(), 'bot', (channel, id) => ids.resolve(channel, id))?.messageId).toBe('M1');
  });

  it('is dispatched before the OneBot-like mapping', async () => {
    const emit = vi.fn(async () => undefined);
    receiveQqSideEvent(emit, 'bot', {}, 'notice.channel.add', raw(), getAdapterLogger('qq', 'test'));
    expect(emit).toHaveBeenCalledWith('notice.receive', expect.objectContaining({ reaction: '76', operation: 'added' }));
  });
});

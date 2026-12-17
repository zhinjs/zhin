import { createMilkyEndpointControl, milkyReactionNotice } from '../src/reaction.js';

describe('milky group message reactions', () => {
  it('maps group_message_reaction to an emoji_reaction notice keyed by the inbox message id', () => {
    const notice = milkyReactionNotice({
      event_type: 'group_message_reaction', time: 1_700_000_000, self_id: 1,
      data: { group_id: 100, user_id: 200, message_seq: 7, face_id: '76', reaction_type: 'face', is_add: true },
    } as never, 'bot');
    expect(notice).toMatchObject({
      name: 'notice.group.emoji_reaction',
      conversation: { kind: 'group', id: '100' },
      messageId: 'group:100:7',
      reaction: '76',
      operation: 'added',
    });
    const removed = milkyReactionNotice({
      event_type: 'group_message_reaction', time: 1_700_000_001, self_id: 1,
      data: { group_id: 100, user_id: 200, message_seq: 7, face_id: '128077', reaction_type: 'emoji', is_add: false },
    } as never, 'bot');
    expect(removed).toMatchObject({ reaction: '👍', operation: 'removed' });
    expect(milkyReactionNotice({ event_type: 'message_receive', data: {} } as never, 'bot')).toBeNull();
  });

  it('sends and cancels reactions with send_group_message_reaction', async () => {
    const call = vi.fn(async (_request: unknown) => ({ status: 'ok' as const, retcode: 0, data: {} }));
    const control = createMilkyEndpointControl(call, async () => undefined);
    const message = { id: 'group:100:7', conversation: { endpoint: { adapter: 'milky', id: 'bot' }, kind: 'group' as const, id: '100' } };
    await expect(control.addReaction!({ message, emoji: '76' })).resolves.toBe('76');
    await expect(control.addReaction!({ message, emoji: '👍' })).resolves.toBe('👍');
    await control.removeReaction!({ message, reactionId: '76' });
    expect(call.mock.calls.map(([request]) => (request as { params: unknown }).params)).toEqual([
      { group_id: 100, message_seq: 7, reaction: '76', reaction_type: 'face', is_add: true },
      { group_id: 100, message_seq: 7, reaction: '128077', reaction_type: 'emoji', is_add: true },
      { group_id: 100, message_seq: 7, reaction: '76', reaction_type: 'face', is_add: false },
    ]);
    await expect(control.addReaction!({ message: { ...message, id: 'friend:1:2' }, emoji: '76' })).resolves.toBeNull();
  });
});

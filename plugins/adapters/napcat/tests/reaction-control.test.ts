import { createNapCatEndpointControl } from '../src/control.js';

it('adds and takes back a group reaction with set_msg_emoji_like', async () => {
  const requestApi = vi.fn(async (_request: unknown) => ({}));
  const control = createNapCatEndpointControl(requestApi, async () => undefined);
  const message = { id: '123', conversation: { endpoint: { adapter: 'napcat', id: 'bot' }, kind: 'group' as const, id: '1' } };
  await expect(control.addReaction!({ message, emoji: '76' })).resolves.toBe('76');
  await control.removeReaction!({ message, reactionId: '76' });
  expect(requestApi.mock.calls.map(([request]) => request)).toEqual([
    { action: 'set_msg_emoji_like', params: { message_id: 123, emoji_id: '76', set: true }, signal: undefined },
    { action: 'set_msg_emoji_like', params: { message_id: 123, emoji_id: '76', set: false }, signal: undefined },
  ]);
  await expect(control.addReaction!({ message: { ...message, id: 'local' }, emoji: '76' })).resolves.toBeNull();
});

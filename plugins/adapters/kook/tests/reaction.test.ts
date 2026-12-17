import { setKookReaction } from '../src/outbound.js';
import type { KookClientTransport } from '../src/ws.js';

const message = (kind: 'private' | 'channel') => ({ id: 'msg', conversation: { endpoint: { adapter: 'kook', id: 'bot' }, kind, id: 'target' } });

describe('KOOK reactions', () => {
  it('adds and removes on channel messages and private messages through their own APIs', async () => {
    const post = vi.fn(async (_path: string, _body: unknown) => ({ code: 0, data: [] }));
    const client = { request: { post } } as unknown as KookClientTransport;
    await setKookReaction(client, { message: message('channel'), emoji: '👍', operation: 'add' });
    await setKookReaction(client, { message: message('private'), emoji: '👍', operation: 'delete' });
    expect(post.mock.calls).toEqual([
      ['/v3/message/add-reaction', { msg_id: 'msg', emoji: '👍' }],
      ['/v3/direct-message/delete-reaction', { msg_id: 'msg', emoji: '👍' }],
    ]);
  });

  it('reports a platform refusal', async () => {
    const client = { request: { post: async () => ({ code: 40000, message: 'no' }) } } as unknown as KookClientTransport;
    await expect(setKookReaction(client, { message: message('channel'), emoji: '👍', operation: 'add' }))
      .rejects.toMatchObject({ code: 'platform_rejected', disposition: 'rejected' });
  });
});

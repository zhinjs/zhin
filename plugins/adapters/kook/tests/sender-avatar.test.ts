import { describe, expect, it } from 'vitest';
import { kookAuthorAvatar, normalizeKookWebhookEvent } from '../src/protocol.js';

describe('kook sender avatar', () => {
  it('reads extra.author.avatar of webhook messages', () => {
    const message = normalizeKookWebhookEvent({
      channel_type: 'GROUP', type: 1, target_id: 'c1', author_id: 'u1', content: 'hi', msg_id: 'm1', msg_timestamp: 1,
      extra: { guild_id: 'g1', author: { id: 'u1', username: 'neo', avatar: 'https://img.kookapp.cn/avatars/u1.png' } },
    } as Parameters<typeof normalizeKookWebhookEvent>[0]);
    expect(message?.authorAvatar).toBe('https://img.kookapp.cn/avatars/u1.png');
  });

  it('keeps only public addresses', () => {
    expect(kookAuthorAvatar('https://img.kookapp.cn/a.png')).toEqual({ authorAvatar: 'https://img.kookapp.cn/a.png' });
    expect(kookAuthorAvatar('javascript:x')).toEqual({});
  });
});

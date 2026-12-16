import { describe, expect, it } from 'vitest';
import { bilibiliAvatarUrl, notificationToComment } from '../src/protocol.js';

describe('bilibili sender avatar', () => {
  it('upgrades hdslb avatars to https', () => {
    expect(bilibiliAvatarUrl('http://i0.hdslb.com/bfs/face/a.jpg')).toBe('https://i0.hdslb.com/bfs/face/a.jpg');
    expect(bilibiliAvatarUrl('//i1.hdslb.com/bfs/face/b.jpg')).toBe('https://i1.hdslb.com/bfs/face/b.jpg');
    expect(bilibiliAvatarUrl('https://i2.hdslb.com/bfs/face/c.jpg')).toBe('https://i2.hdslb.com/bfs/face/c.jpg');
    expect(bilibiliAvatarUrl('')).toBeUndefined();
    expect(bilibiliAvatarUrl(undefined)).toBeUndefined();
  });

  it('keeps the notifying user avatar on the rebuilt comment', () => {
    const comment = notificationToComment({
      id: 1,
      user: { mid: 7, nickname: 'up', avatar: 'http://i0.hdslb.com/bfs/face/a.jpg' },
      item: { type: 'reply', business_id: 1, subject_id: 100, root_id: 0, source_id: 200, target_id: 0, source_content: 'hi' },
    } as Parameters<typeof notificationToComment>[0]);
    expect(comment?.reply.member).toEqual({ mid: '7', uname: 'up', avatar: 'http://i0.hdslb.com/bfs/face/a.jpg' });
  });
});

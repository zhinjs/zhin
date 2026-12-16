import { describe, expect, it } from 'vitest';
import { qqSenderAvatar } from '../src/protocol.js';

describe('qq official sender avatar', () => {
  const openid = '0123456789ABCDEF0123456789ABCDEF';
  it('derives the qqapp avatar of group / C2C openids', () => {
    expect(qqSenderAvatar('102000000', { authorId: openid, channelKind: 'group' }))
      .toBe(`https://q.qlogo.cn/qqapp/102000000/${openid}/100`);
    expect(qqSenderAvatar('102000000', { authorId: openid, channelKind: 'private' }))
      .toBe(`https://q.qlogo.cn/qqapp/102000000/${openid}/100`);
  });

  it('prefers the address the event carries and derives nothing for guild ids', () => {
    expect(qqSenderAvatar('102000000', { authorId: '1234', channelKind: 'channel', authorAvatar: 'https://thirdqq.qlogo.cn/g?b=oidb&k=x' }))
      .toBe('https://thirdqq.qlogo.cn/g?b=oidb&k=x');
    expect(qqSenderAvatar('102000000', { authorId: '1234', channelKind: 'channel' })).toBeUndefined();
    expect(qqSenderAvatar('not-numeric', { authorId: openid, channelKind: 'group' })).toBeUndefined();
  });
});

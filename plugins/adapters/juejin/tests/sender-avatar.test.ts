import { describe, expect, it } from 'vitest';
import { flattenComments } from '../src/protocol.js';

describe('juejin sender avatar', () => {
  it('keeps user_info.avatar_large on comments', () => {
    const [comment] = flattenComments('7300000000000000001', [{
      comment_info: { comment_id: '7300000000000000002', user_id: '1000', item_id: '7300000000000000001', comment_content: 'hi', ctime: 1 },
      user_info: { user_id: '1000', user_name: 'neo', avatar_large: 'https://p3-juejin.byteimg.com/avatar.png' },
    }]);
    expect(comment).toMatchObject({ userName: 'neo', userAvatar: 'https://p3-juejin.byteimg.com/avatar.png' });
  });
});

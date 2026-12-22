import { describe, expect, it } from 'vitest';
import type { EndpointEventEmitter } from '../../src/index.js';
import type { OneBotLikeNotice } from '../../src/onebot/index.js';
import { receiveOneBotLikeSideEvent } from '../../src/onebot/dispatch.js';
import { resolveSideEventDedupeKey } from '../../src/onebot/normalize.js';

async function notice(raw: Record<string, unknown>, platform = 'onebot'): Promise<OneBotLikeNotice | undefined> {
  let captured: OneBotLikeNotice | undefined;
  const emit: EndpointEventEmitter = async (name, payload) => { if (name === 'notice.receive') captured = payload as OneBotLikeNotice; };
  await receiveOneBotLikeSideEvent(emit, { adapter: 'onebot11', endpointKey: 'bot', platform, raw });
  return captured;
}

describe('OneBot-like message reactions', () => {
  it('reads NapCat group_msg_emoji_like (likes list, is_add)', async () => {
    const raw = { post_type: 'notice', notice_type: 'group_msg_emoji_like', group_id: 1, user_id: 2, message_id: 9, time: 5,
      likes: [{ emoji_id: '76', count: 1 }], is_add: true };
    expect(await notice(raw, 'napcat')).toMatchObject({ name: 'notice.group.emoji_reaction', messageId: '9', reaction: '76',
      operation: 'added', actor: { id: '2' }, conversation: { kind: 'group', id: '1' } });
    expect(await notice({ ...raw, is_add: false }, 'napcat')).toMatchObject({ operation: 'removed' });
    expect(resolveSideEventDedupeKey(raw, 'notice')).not.toBe(resolveSideEventDedupeKey({ ...raw, is_add: false }, 'notice'));
    expect(resolveSideEventDedupeKey(raw, 'notice'))
      .not.toBe(resolveSideEventDedupeKey({ ...raw, likes: [{ emoji_id: '66', count: 1 }] }, 'notice'));
  });

  it('reads Lagrange reaction notices (code, sub_type add / remove)', async () => {
    const raw = { post_type: 'notice', notice_type: 'reaction', sub_type: 'add', group_id: 1, operator_id: 3, message_id: 9, code: '66', count: 1, time: 5 };
    expect(await notice(raw)).toMatchObject({ name: 'notice.group.emoji_reaction', messageId: '9', reaction: '66', operation: 'added', actor: { id: '3' } });
    expect(await notice({ ...raw, sub_type: 'remove' })).toMatchObject({ operation: 'removed' });
  });
});

import { describe, expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';

describe('dingtalk protocol audit regressions', () => {
  it('encodes canonical mention segments into text, markdown, and at.atUserIds', () => {
    const textBody = formatOutboundBody([
      { type: 'mention', data: { target: 'staff_1', name: 'Bob' } },
      { type: 'text', data: { text: 'ping' } },
    ]);
    expect(textBody).toEqual({
      msgtype: 'text',
      text: { content: '@Bob ping' },
      at: { atUserIds: ['staff_1'], isAtAll: false },
    });

    const mdBody = formatOutboundBody([
      { type: 'mention', data: { target: 'staff_2' } },
      { type: 'markdown', data: { title: 'Alert', content: '**check**' } },
    ]);
    expect(mdBody).toEqual({
      msgtype: 'markdown',
      markdown: { title: 'Alert', text: '@staff_2 **check**' },
      at: { atUserIds: ['staff_2'], isAtAll: false },
    });
  });
});

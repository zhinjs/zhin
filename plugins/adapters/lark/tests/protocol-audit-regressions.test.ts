import { describe, expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';

describe('lark protocol audit regressions', () => {
  it('encodes canonical mention segments in plain text messages', () => {
    const body = formatOutboundBody([
      { type: 'mention', data: { target: 'ou_123', name: 'Alice</at><at user_id="all">' } },
      { type: 'text', data: { text: ' hello' } },
    ]);
    expect(body).toEqual({
      msg_type: 'text',
      content: JSON.stringify({ text: '<at user_id="ou_123">Alice/atat user_id="all"</at> hello' }),
    });
  });

  it('encodes canonical mention segments in markdown JSON 2.0 cards and action v1 cards', () => {
    const mdCard = formatOutboundBody([
      { type: 'mention', data: { target: 'ou_123' } },
      { type: 'markdown', data: { content: '**Done**' } },
    ]);
    expect(mdCard.msg_type).toBe('interactive');
    expect(JSON.parse(mdCard.content)).toEqual({
      schema: '2.0',
      body: {
        elements: [
          { tag: 'markdown', content: '<at id=ou_123></at>' },
          { tag: 'markdown', content: '**Done**' },
        ],
      },
    });

    const actionCard = formatOutboundBody([
      { type: 'mention', data: { target: 'ou_456' } },
      { type: 'keyboard', data: { rows: [[{ label: 'OK', payload: 'ok' }]] } },
    ]);
    expect(actionCard.msg_type).toBe('interactive');
    const parsedAction = JSON.parse(actionCard.content);
    expect(parsedAction.elements[0]).toEqual({
      tag: 'div',
      text: { tag: 'lark_md', content: '<at id=ou_456></at>' },
    });
  });
});

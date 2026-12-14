import { describe, expect, it } from 'vitest';
import { formatOutboundActions } from '../src/protocol.js';

describe('telegram protocol audit regressions', () => {
  it('encodes canonical mention segments in plain text and markdown modes', () => {
    const plain = formatOutboundActions('1001', [
      { type: 'mention', data: { target: 'alice' } },
      { type: 'text', data: { text: ' hello' } },
    ]);
    expect(plain).toEqual([
      { method: 'sendMessage', params: { chat_id: 1001, text: '@alice hello' } },
    ]);

    const html = formatOutboundActions('1001', [
      { type: 'mention', data: { target: '123', name: 'A<B>' } },
      { type: 'markdown', data: { content: ' **hi**' } },
    ]);
    expect(html).toEqual([
      { method: 'sendMessage', params: { chat_id: 1001, text: '@A&lt;B&gt; <b>hi</b>', parse_mode: 'HTML' } },
    ]);
  });
});

import { expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });

it('mentions only what a mention segment names', () => {
  expect(formatOutboundBody([{ type: 'mention', data: { target: 'u1' } }, text(' a<b')]).data).toEqual({ content: '<@u1> a<b' });
  for (const payload of ['<@all>', [text('<@all>')], [text('<'), text('@all>')], [{ type: 'markdown', data: { content: '<@all>' } }]]) {
    expect(formatOutboundBody(payload).data).toEqual({ content: '<\u2060@all>' });
  }
});

import { describe, expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';
import { withoutLarkBroadcast } from '../src/mention-text.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });
const markdown = (content: string) => ({ type: 'markdown', data: { content } });
const keyboard = { type: 'keyboard', data: { rows: [[{ id: 'b', label: 'ok', payload: 'p' }]] } };
const image = { type: 'image', data: { media: { kind: 'file', value: 'img_1' } } };
const all = '<at user_id="all"></at>';

describe('Lark mentions come from segments', () => {
  it('sends mention segments in text and cards', () => {
    expect(JSON.parse(formatOutboundBody([{ type: 'mention', data: { target: 'all', name: '所有人' } }, text(' hi')]).content).text)
      .toBe('<at user_id="all">所有人</at> hi');
    expect(formatOutboundBody([{ type: 'mention', data: { target: 'all' } }, markdown('hi')]).content).toContain('<at id=all></at>');
  });

  it('keeps a mention target inside its own tag', () => {
    const { content } = formatOutboundBody([{ type: 'mention', data: { target: 'ou_1"></at><at user_id="x' } }]);
    expect(JSON.parse(content).text.match(/<at /g)).toHaveLength(1);
  });

  it.each([
    ['string', all],
    ['text', [text(all)]],
    ['adjacent text', [text('<a'), text('t user_id="all"></at>')]],
    ['mention name', [{ type: 'mention', data: { target: 'ou_1', name: `</at>${all}` } }]],
    ['post', [text(all), image]],
    ['markdown', [markdown('<at id=all></at>')]],
    ['markdown and text', [text(all), markdown('x')]],
    ['markdown with buttons', [markdown("<AT id='all'></AT>"), keyboard]],
  ])('keeps %s readable without notifying', (_name, payload) => {
    const { content } = formatOutboundBody(payload);
    expect(JSON.stringify(JSON.parse(content))).not.toMatch(/<at [^>]*all/i);
  });

  it('keeps only tags for exactly one user in Markdown', () => {
    for (const kept of ['<at id=ou_1></at>', '<at user_id="ou_1">A</at>', '<at email=all@example.com></at>', '<attr> a < b']) {
      expect(withoutLarkBroadcast(kept)).toBe(kept);
    }
    for (const literal of ['<at id=all></at>', '<at id="all"></at>', '<at id=all/>', '<at id=@all></at>', '<at ids=ou_1,all></at>', '<at\nid=all></at>', '<at x=1 id=all></at>', '<at id=ou_1 user_id=all></at>', '<at id=&#97;ll></at>']) {
      expect(withoutLarkBroadcast(literal)).toBe(literal.replace('<at', '<\u2060at'));
    }
  });
});

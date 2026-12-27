import { describe, expect, it } from 'vitest';
import { formatOutboundKmarkdown } from '../src/protocol.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });
const markdown = (content: string) => ({ type: 'markdown', data: { content } });
const all = '(met)all(met)';

describe('KOOK mentions come from segments', () => {
  it('sends mention segments, canonical and legacy', () => {
    expect(formatOutboundKmarkdown([{ type: 'mention', data: { target: 'all' } }, text(' hi')])).toBe(`${all} hi`);
    expect(formatOutboundKmarkdown([{ type: 'mention', data: { target: '42', name: 'A' } }, text(' hi')])).toBe('(met)42(met) hi');
    expect(formatOutboundKmarkdown([{ type: 'at', data: { user_id: 'all' } }])).toBe(all);
  });

  it.each([
    ['string', all],
    ['text', [text(all)]],
    ['upper case', [text('(MET)here(MET)')]],
    ['adjacent text', [text('(me'), text('t)all(met)')]],
    ['next to a mention', [{ type: 'mention', data: { target: '1' } }, text('all(met)(met)all(met)')]],
    ['markdown', [markdown(`**x** ${all}`)]],
    ['markdown after a user', [markdown('(met)1(met)all(met)')]],
    ['link label', [{ type: 'link', data: { text: all, url: 'https://example.com' } }]],
    ['role', [markdown('(rol)9(rol)')]],
  ])('keeps %s readable without notifying', (_name, payload) => {
    const sent = formatOutboundKmarkdown(payload).replace(/\(met\)\d+\(met\)/g, '');
    expect(sent).not.toMatch(/\((?:met|rol)\)(?:all|here|\d+)\((?:met|rol)\)/i);
    expect(sent).toContain('\u2060');
  });

  it('keeps user mentions in Markdown and leaves ordinary text alone', () => {
    expect(formatOutboundKmarkdown([markdown('(met)1(met) 和 (met)2(met) (a)')])).toBe('(met)1(met) 和 (met)2(met) (a)');
    expect(formatOutboundKmarkdown('f(x) (metal)')).toBe('f(x) (metal)');
  });
});

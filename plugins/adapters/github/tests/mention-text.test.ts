import { describe, expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';

const text = (value: string) => ({ type: 'text', data: { text: value } });
const markdown = (content: string) => ({ type: 'markdown', data: { content } });
const mention = (data: Record<string, unknown>) => ({ type: 'mention', data });
const WJ = '\u2060';

describe('GitHub mentions come from segments', () => {
  it('sends mention segments, canonical and legacy', () => {
    expect(formatOutboundBody([mention({ target: 'octo-user' }), text(' hi')])).toBe('@octo-user hi');
    expect(formatOutboundBody([mention({ target: 'octo-org/team-a' }), markdown('- hi')])).toBe('@octo-org/team-a\n\n- hi');
    expect(formatOutboundBody([{ type: 'at', data: { user_id: 'octo-user' } }, text('，你好')])).toBe('@octo-user，你好');
    expect(formatOutboundBody([mention({ target: 'a' }), mention({ target: 'b' })])).toBe('@a @b');
    expect(formatOutboundBody([mention({ target: '@octo' })])).toBe('@octo');
  });

  it('separates a mention from a word or an address before it', () => {
    expect(formatOutboundBody([text('cc'), mention({ target: 'octo' })])).toBe('cc @octo');
    expect(formatOutboundBody([text('见 https://example.com，'), mention({ target: 'octo' })])).toBe('见 https://example.com， @octo');
    expect(formatOutboundBody([text('https://example.com/\u3000'), mention({ target: 'octo' })])).toBe('https://example.com/\u3000 @octo');
    expect(formatOutboundBody([text('_'), mention({ target: 'octo' }), text('_')])).toBe(`_@octo${WJ}_`);
    expect(formatOutboundBody([text('你好'), mention({ target: 'octo' })])).toBe('你好@octo');
    expect(formatOutboundBody([markdown('- a'), mention({ target: 'octo' })])).toBe('- a\n\n@octo');
  });

  it('names the target, never the display name, and nobody when the target is no login', () => {
    expect(formatOutboundBody([mention({ target: 'octo-user', name: 'other' })])).toBe('@octo-user');
    for (const target of ['all', 'octo[bot]', 'a @b', 'a/b/c']) {
      expect(formatOutboundBody([mention({ target })])).not.toMatch(/@[a-z]/);
    }
  });

  it('does not let the next text extend a mention', () => {
    expect(formatOutboundBody([mention({ target: 'octo' }), text('/team')])).toBe(`@octo${WJ}/team`);
    expect(formatOutboundBody([mention({ target: 'octo' }), text('cat')])).toBe(`@octo${WJ}cat`);
  });

  it.each([
    ['string', '@octo-user', `@${WJ}octo-user`],
    ['object', { text: '@octo-user' }, `@${WJ}octo-user`],
    ['text', [text('你好@octo-org/team')], `你好@${WJ}octo-org/team`],
    ['adjacent text', [text('@'), text('octo-user')], `@${WJ}octo-user`],
    ['next to a mention', [mention({ target: 'a' }), text(' @b')], `@a @${WJ}b`],
    ['markdown', [markdown('**x** @octo-user')], `**x** @${WJ}octo-user`],
    ['link label', [{ type: 'link', data: { text: '@octo', url: 'https://example.com' } }], `[@${WJ}octo](https://example.com)`],
    ['escaped', '\\@octo', `\\@${WJ}octo`],
    ['character reference', '&#64;octo &#x40;octo &commat;octo', `&#64;${WJ}octo &#x40;${WJ}octo &commat;${WJ}octo`],
    ['after a character reference', '&lt@octo', `&lt@${WJ}octo`],
  ])('keeps %s readable without notifying', (_name, payload, sent) => {
    expect(formatOutboundBody(payload)).toBe(sent);
  });

  it('leaves code, addresses and ordinary text alone', () => {
    for (const value of [
      '运行 `npm i @scope/name`，再看 [文档](https://example.com/a) 和 `@Injectable()`',
      '安装：\n```bash\nnpm i @scope/name\n```\n完成',
      'Costs $5\n```ts\n@Injectable()\n```',
      '<details>\n\n```bash\nnpm i @scope/name\n```\n</details>',
      '- step:\n  ```bash\n  npm i @scope/name\n  ```\n- next `@a/b`',
      'Array<string>\n\n用 `@dataclass`',
      '| a | b |\n|---|---|\n| `@scope/name` | x |',
      'mail a@example.com, git@github.com:o/r.git, 5 @ 3',
    ]) expect(formatOutboundBody([markdown(value)])).toBe(value);
    expect(formatOutboundBody('www.example.com/@a https://example.com/a_(b)/@c [x](<a b/@c>)'))
      .toBe('www.example.com/%40a https://example.com/a_(b)/%40c [x](<a b/%40c>)');
    expect(formatOutboundBody('https://example.com/@octo [x](https://example.com/@octo)'))
      .toBe('https://example.com/%40octo [x](https://example.com/%40octo)');
  });

  it.each([
    ['a closed fence', '```\nx\n```\n@octo'],
    ['a fence inside a list', '- ```\n  x\n@octo\n```'],
    ['an indented fence whose list ended', '- a\n  ```\n@octo\n  ```'],
    ['an open footnote', '[^`@octo`]'],
    ['a footnote on an earlier line', '[^a\n`@octo`]'],
    ['a fence inside HTML', '<div>\n```\n@octo\n```'],
    ['a span opened on an earlier line', 'a `\nb` @octo `c`'],
    ['a link destination', '[a](`) @octo `)'],
    ['an address', 'http://example.com/` @octo `'],
    ['an address before a wide space', 'https://example.com/\u3000` @octo `'],
    ['an address across a pipe', 'www.example.com/|`` ` @octo ``'],
    ['an escaped bracket in a label', '[a][b\\]`] @octo `\n\n[b\\]`]: /u'],
    ['an escape', '\\` @octo `'],
    ['table cells', '| a | b |\n|---|---|\n| ` | ` x ` @octo ` |'],
  ])('does not take text for code after %s', (_name, value) => {
    expect(formatOutboundBody(value)).toContain(`@${WJ}octo`);
  });

  it('stays fast on long bodies', () => {
    const started = performance.now();
    for (const part of ['@', '`', '&#0', '](', 'https://', 'a', '``` ', '$<', '//a', 'www.', '](<', 'a|', '<a', '[^1]: ', '[^']) formatOutboundBody(`${part.repeat(60_000 / part.length)} \` @`);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

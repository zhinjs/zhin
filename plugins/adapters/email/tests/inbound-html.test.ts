import { expect, it } from 'vitest';
import { parseInboundMail } from '../src/inbound-mail.js';
import { formatInboundContent, htmlToText, parseEmailMessage } from '../src/protocol.js';

const head = 'From: actor@example.com\r\nTo: bot@example.com\r\nMessage-ID: <m@example.com>\r\nSubject: probe\r\nMIME-Version: 1.0\r\n';
const htmlMail = (html: string) => `${head}Content-Type: text/html; charset=utf-8\r\n\r\n${html}`;
const part = (type: string, body: string, extra = '') => `--b\r\nContent-Type: ${type}\r\n${extra}\r\n${body}\r\n`;
const multipart = (kind: string, ...parts: string[]) => `${head}Content-Type: multipart/${kind}; boundary=b\r\n\r\n${parts.join('')}--b--\r\n`;
const read = async (source: string) => formatInboundContent(parseEmailMessage(await parseInboundMail(source), 1));

// Received HTML is under the sender's control, so none of these may hold up the event loop or lose the mail.
it.each([
  ['deep nesting', '<b>'.repeat(200_000)],
  ['very wide lists', '<li>a</li>'.repeat(300_000)],
  ['long blank runs across tags', '<b> </b>'.repeat(200_000)],
  ['long blank runs in preformatted text', `<pre>${' '.repeat(1_500_000)}`],
  ['a tag of blanks', `<${' '.repeat(1_500_000)}>`],
])('delivers a mail with %s promptly', async (_name, body) => {
  const started = performance.now();
  expect(await read(htmlMail(`<p>start</p>${body}`))).toContain('start');
  expect(performance.now() - started).toBeLessThan(5_000);
});

it('turns an HTML-only mail into readable text with its links', async () => {
  const text = await read(htmlMail('<html><head><title>hidden</title><style>p{}</style></head><body><h1>你好</h1>'
    + '<p>Caf&eacute; &mdash; <a href="https://example.com/verify?a=1&amp;b=2">verify</a></p><ul><li>one</li><li>two</li></ul></body></html>'));
  expect(text).toBe('Subject: probe\n\n# 你好\n\nCafé — verify (https://example.com/verify?a=1&b=2)\n\n- one\n\n- two');
});

it('keeps the plain text alternative as the sender wrote it', async () => {
  const parsed = await parseInboundMail(multipart('alternative', part('text/plain', 'plain  body'), part('text/html', '<p>rich body</p>')));
  expect(parsed.text?.trim()).toBe('plain  body');
  expect(parsed.html).toContain('<p>rich body</p>');
});

it('keeps every part of a mail that mixes HTML and plain text, and its attachments', async () => {
  const parsed = await parseInboundMail(multipart('mixed', part('text/html', '<p>rich body</p>'), part('text/plain', 'Café footer <x@example.com>', 'Content-Transfer-Encoding: 8bit\r\n').replace('text/plain', 'text/plain; charset=utf-8'),
    part('application/pdf; name=a.pdf', 'aGk=', 'Content-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n')));
  expect(parsed.text).toMatch(/^rich body\s+Café footer <x@example\.com/);
  expect(parsed).not.toHaveProperty('textConversionError');
  expect(parsed.attachments.map(item => [item.filename, item.content.toString()])).toEqual([['a.pdf', 'hi']]);
});

it('converts received HTML without turning escaped markup into tags', () => {
  expect(htmlToText('&lt;b&gt; &LT;i&GT; &nvlt; &copy;')).toBe('<b> <i> &nvlt; ©');
  expect(htmlToText('<form action="/x"><p>inside a form</p></form>')).toBe('inside a form');
  expect(htmlToText(`<img src="data:image/png;base64,${'A'.repeat(3_000_000)}"><p>after the image</p>`)).toContain('after the image');
});

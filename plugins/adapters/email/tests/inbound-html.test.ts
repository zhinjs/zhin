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

it('stays fast on repeated and unclosed markup', () => {
  const started = performance.now();
  for (const unit of ['<style>a</style>\r\n', '<script></script>', '<form></form>', '<a href="', "<p title='", '<title>', '<!--', '<ul><li>']) htmlToText(unit.repeat(50_000));
  expect(performance.now() - started).toBeLessThan(5_000);
});

it('turns an HTML-only mail into readable text with its links', async () => {
  const text = await read(htmlMail('<html><head><title>hidden</title><style>p{}</style></head><body><h1>你好</h1>'
    + '<p>Caf&eacute; &mdash; <a href="https://example.com/verify?a=1&amp;b=2">verify</a></p><ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul></body></html>'));
  expect(text).toBe('Subject: probe\n\n# 你好\n\nCafé — verify (https://example.com/verify?a=1&b=2)\n\n- one\n  - nested\n- two');
});

it('keeps the plain text alternative as the sender wrote it', async () => {
  const parsed = await parseInboundMail(multipart('alternative', part('text/plain', 'plain  body'), part('text/html', '<p>rich body</p>')));
  expect(parsed.text?.trim()).toBe('plain  body');
  expect(parsed.html).toContain('<p>rich body</p>');
});

it('keeps every part of a mail that mixes HTML and plain text, and its attachments', async () => {
  const parsed = await parseInboundMail(multipart('mixed', part('text/html', '<p>rich body</p>'), part('text/plain', 'see example.com\n  or <x@example.com>'),
    part('application/pdf; name=a.pdf', 'aGk=', 'Content-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n')));
  expect(parsed.text?.trim()).toBe('rich body\nsee example.com\n  or <x@example.com>');
  expect(parsed).not.toHaveProperty('textConversionError');
  expect(parsed.html).toContain('<p>rich body</p>');
  expect(parsed.attachments.map(item => [item.filename, item.content.toString()])).toEqual([['a.pdf', 'hi']]);
});

it('keeps the plain text message next to an HTML footer', async () => {
  const alternative = (...parts: string[]) => `--b\r\nContent-Type: multipart/alternative; boundary=c\r\n\r\n${parts.join('').replaceAll('--b\r\n', '--c\r\n')}--c--\r\n`;
  const footer = part('text/html', '<p>disclaimer</p>');
  const plainOnly = await parseInboundMail(multipart('mixed', alternative(part('text/plain', 'the message')), footer));
  expect(plainOnly.text).toMatch(/^the message\s+disclaimer$/);
  const both = await parseInboundMail(multipart('mixed', alternative(part('text/plain', 'the message'), part('text/html', '<b>rich</b>')), footer));
  expect(both.text).toMatch(/^the message\s+disclaimer$/);
});

it('reads HTML whose plain text alternative is missing or blank', async () => {
  const alternative = `--b\r\nContent-Type: multipart/alternative; boundary=c\r\n\r\n--c\r\nContent-Type: text/html\r\n\r\n<p>the message</p>\r\n--c--\r\n`;
  expect((await parseInboundMail(multipart('mixed', alternative, part('text/plain', 'footer')))).text).toMatch(/^the message\s+footer$/);
  expect(await read(multipart('alternative', part('text/plain', ' '), part('text/html', '<p>the message</p>')))).toContain('the message');
  expect(await read(multipart('mixed', part('text/html', '<p>the message</p>')))).toBe('Subject: probe\n\nthe message');
});

it.each([
  ['escaped markup', '&lt;b&gt; &LT;i&GT; &copy; It&#146;s &nbsp;ok', '<b> <i> © It’s ok'],
  ['a form around the mail', '<form action="/x"><p>inside a form</p></form>', 'inside a form'],
  ['a raw less-than sign', "<p>I <3 you, it's great, 1 < 2</p><p>second</p>", "I <3 you, it's great, 1 < 2\n\nsecond"],
  ['stray quotes in tags', `<p>one</p><a href="https://x.com/"">link</a><font face=Arial"><b>two</b></font><p title=it's>three</p>`, 'one\n\nlink (https://x.com/)two\n\nthree'],
  ['an unclosed attribute', '<p>one</p><p title="oops>two</p>', 'one\n\ntwo'],
  ['blocks that open without closing the previous one', 'Hi<div>second<p>third<p>fourth', 'Hi\nsecond\n\nthird\n\nfourth'],
  ['table cells', '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td></td><td>2</td></tr></table>', 'a | b\n1 | 2'],
  ['preformatted text', '<pre>a\n  b</pre>c', 'a\n  b\n\nc'],
  ['links shown as their own address', '<a href="mailto:a@b.c">a@b.c</a> <a href="https://b.c/">b.c</a>', 'a@b.c b.c'],
  ['an empty title', '<head><title/></head><p>message</p>', 'message'],
  ['a title that never closes', '<title>t<p>message', 't\n\nmessage'],
  ['a link that never closes', '<p><a href="https://e.co/v">Verify', 'Verify (https://e.co/v)'],
  ['blanks inside a link', '<a href="https://e.co/v?t=ab\r\ncd">a</a> <a href="mailto:a@b.c?subject=hello world">b</a>', 'a (https://e.co/v?t=abcd) b (mailto:a@b.c?subject=hello%20world)'],
  ['a list of plain links', '<ul><li><a href="https://b.co">https://b.co</a></li><li></ul><p>after</p>', '- https://b.co\n\nafter'],
  ['quoted replies', '<p>new</p><blockquote><p>old</p><pre>x\ny</pre><blockquote>older</blockquote></blockquote><hr>sig', 'new\n\n> old\n\n> x\n> y\n\n> > older\n\n---\nsig'],
  ['character data that never closes', '<p>a</p><![CDATA[<p>message</p><p>more</p>', 'a\n\nmessage\n\nmore'],
  ['images', '<img src="cid:x" alt="logo"><img src="https://t.example/p" width="1" height="1">', '[图片：logo]'],
  ['characters whose lower case is longer', `<p>${'İ'.repeat(12)}</p><STYLE>p{}</STYLE ><p>tail</p>`, `${'İ'.repeat(12)}\n\ntail`],
])('reads %s', (_name, html, expected) => {
  expect(htmlToText(html)).toBe(expected);
});

it('says so when it leaves out the end of a very long mail', () => {
  expect(htmlToText(`${'word '.repeat(600_000)}<p>tail</p>`)).toMatch(/已省略后续内容\]$/);
});

it('limits the text of quoted blank lines and of many parts together', async () => {
  const quoted = `${'<blockquote>'.repeat(5)}<pre>x${'\n'.repeat(400_000)}y`;
  expect(htmlToText(quoted).length).toBeLessThan(2_200_000);
  const { text } = await parseInboundMail(multipart('mixed', part('text/html', '<p>first</p>'), ...Array.from({ length: 12 }, () => part('text/html', quoted))));
  expect(text).toMatch(/^first\n/);
  expect(text!.length).toBeLessThan(2_200_000);
});

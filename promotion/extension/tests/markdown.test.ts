import { linksToText, markdownToHtml, plainText, stripImages, stripRawHtml } from '../core/markdown.js';

describe('markdownToHtml', () => {
  it('renders the subset used by promotion posts', () => {
    const html = markdownToHtml(
      '## 10 行跑起来\n\n一段 **加粗** 和 `code`，见 [文档](https://zhin.js.org)。\n\n```ts\nconst a = 1 < 2\n```\n\n- 文档：https://zhin.js.org\n- 第二项\n\n> 引用',
    );
    expect(html).toBe(
      '<h2>10 行跑起来</h2>' +
        '<p>一段 <strong>加粗</strong> 和 <code>code</code>，见 <a href="https://zhin.js.org">文档</a>。</p>' +
        '<pre><code class="language-ts">const a = 1 &lt; 2</code></pre>' +
        '<ul><li>文档：<a href="https://zhin.js.org">https://zhin.js.org</a></li><li>第二项</li></ul>' +
        '<blockquote><p>引用</p></blockquote>',
    );
  });

  it('escapes raw HTML', () => {
    expect(markdownToHtml('<script>x</script>')).toBe('<p>&lt;script&gt;x&lt;/script&gt;</p>');
  });

  it('does not let bare-URL autolinking break out of generated attributes', () => {
    const html = markdownToHtml('![x http://a.com/y](https://i.com/p.png) [t](http://a/(http://b/x) https://z.com?a="1"');
    expect(html).toContain('<img src="https://i.com/p.png" alt="x http://a.com/y">');
    expect(html).not.toMatch(/alt="[^"]*<a /);
    expect(html).toContain('<a href="https://z.com?a=">https://z.com?a=</a>&quot;1&quot;');
  });

  it('renders WeChat code blocks as scrollable pre with <br> line breaks', () => {
    const html = markdownToHtml('```ts\nif (a) {\n  b()\n}\n```', { codeBlock: 'weixin' });
    expect(html).toContain('overflow-x:auto');
    expect(html).toContain('if (a) {<br>&nbsp;&nbsp;b()<br>}');
  });
});

describe('content rules', () => {
  it('turns links into plain text but leaves code blocks alone', () => {
    expect(linksToText('见 [文档](https://zhin.js.org/) 和 https://github.com/zhinjs/zhin\n```\nhttps://keep.me\n```')).toBe(
      '见 文档（zhin.js.org） 和 github.com/zhinjs/zhin\n```\nhttps://keep.me\n```',
    );
    expect(linksToText('[https://zhin.js.org](https://zhin.js.org)')).toBe('zhin.js.org');
    expect(linksToText('![logo](https://a/b.png) 和 (https://c.com)')).toBe('![logo](https://a/b.png) 和 (c.com)');
  });

  it('strips README HTML blocks without eating text that mentions tags in inline code', () => {
    expect(stripRawHtml('# T\n\nWrap it in a `<div>` element.\n\n## Usage\n\nmore')).toBe('# T\n\nWrap it in a `<div>` element.\n\n## Usage\n\nmore');
    expect(stripRawHtml('<p align="center">\n  <img src="x">\n</p>\n\ntext\n<!--\nnote\n-->\nafter')).toBe('\ntext\nafter');
  });

  it('strips images and counts them', () => {
    expect(stripImages('a ![x](https://i/x.png) b\n\n\n\nc')).toEqual({ text: 'a  b\n\nc', count: 1 });
  });

  it('converts markdown to plain text', () => {
    expect(plainText('## 标题\n- **一** [链接](https://x)\n```\ncode\n```')).toBe('标题 一 链接 code');
  });
});

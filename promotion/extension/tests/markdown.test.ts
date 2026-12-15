import { linksToText, markdownToHtml, plainText, stripImages } from '../core/markdown.js';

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
  });

  it('strips images and counts them', () => {
    expect(stripImages('a ![x](https://i/x.png) b\n\n\n\nc')).toEqual({ text: 'a  b\n\nc', count: 1 });
  });

  it('converts markdown to plain text', () => {
    expect(plainText('## 标题\n- **一** [链接](https://x)\n```\ncode\n```')).toBe('标题 一 链接 code');
  });
});

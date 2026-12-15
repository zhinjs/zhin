import { PLATFORMS, looksLikeLoginPage, markdownToHtml, parsePost } from './platforms.js';

describe('promotion extension platforms', () => {
  it('detects redirects to a sign-in page', () => {
    expect(looksLikeLoginPage('https://account.cnblogs.com/signin?returnUrl=x')).toBe(true);
    expect(looksLikeLoginPage('https://passport.csdn.net/login')).toBe(true);
    expect(looksLikeLoginPage('https://i.cnblogs.com/posts')).toBe(false);
  });

  it('strips draft comments from the post body', () => {
    const post = parsePost('---\ntitle: Hi\n---\n<!-- 草稿 -->\n\n正文');
    expect(post).toEqual({ title: 'Hi', body: '正文' });
    expect(parsePost('---\ntitle: Hi\n---\n正文\n```html\n<!-- keep -->\n```').body).toContain('<!-- keep -->');
  });

  it('has unique ids and https editors', () => {
    expect(new Set(PLATFORMS.map((p) => p.id)).size).toBe(PLATFORMS.length);
    for (const p of PLATFORMS) expect(p.editor.startsWith('https://')).toBe(true);
  });
});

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
});

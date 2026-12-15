import { PLATFORMS, looksLikeLoginPage, parsePost } from './platforms.js';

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

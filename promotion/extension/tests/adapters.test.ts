import { ADAPTERS, getAdapter } from '../adapters/index.js';
import { adaptPost, blockingIssues, editorUrl } from '../core/adapter.js';

const post = {
  title: 'Zhin.js：用 TypeScript 写一次，跑在 20+ 聊天平台的机器人框架',
  summary: '一句话介绍',
  tags: ['TypeScript'],
  keywords: [],
  cover: '',
  body: '介绍，见 [文档](https://zhin.js.org)。\n\n```ts\nconst a = 1\n```',
};

describe('platform adapters', () => {
  it('have unique ids, https editors and a login check', () => {
    expect(new Set(ADAPTERS.map((a) => a.id)).size).toBe(ADAPTERS.length);
    for (const a of ADAPTERS) {
      expect(editorUrl(a, {}).startsWith('https://')).toBe(true);
      expect(a.login?.kind).toBeTruthy();
      expect(a.loginUrl.startsWith('https://')).toBe(true);
    }
  });

  it('builds editor URLs from the login context', () => {
    expect(editorUrl(getAdapter('oschina'), { uid: '42' })).toBe('https://my.oschina.net/u/42/blog/ai-write');
    expect(editorUrl(getAdapter('weixin'), { token: '7' })).toContain('appmsg_edit_v2&action=edit&isNew=1&type=77&token=7');
    expect(getAdapter('oschina').login.loggedIn.exec('https://my.oschina.net/u/4103059/')?.groups?.uid).toBe('4103059');
    expect(getAdapter('weixin').login.loggedIn.exec('https://mp.weixin.qq.com/cgi-bin/home?t=home/index&token=123')?.groups?.token).toBe('123');
    expect(getAdapter('weixin').login.loggedIn.test('https://mp.weixin.qq.com/')).toBe(false);
  });

  it('tells cnblogs "blog not opened yet" apart from logged out', () => {
    const { test } = getAdapter('cnblogs').login;
    expect(test({ userId: 'x', blogApp: null })).toBe('setup');
    expect(test({ userId: 'x', blogApp: 'me' })).toBe('logged-in');
    expect(test({})).toBe('logged-out');
  });

  it('applies platform rules: WeChat drops external links and uses scrollable code blocks', () => {
    const a = adaptPost(getAdapter('weixin'), post);
    expect(a.markdown).toContain('文档（zhin.js.org）');
    expect(a.html).not.toContain('<a ');
    expect(a.html).toContain('overflow-x:auto');
    expect(a.issues.some((i) => i.text.includes('站外链接'))).toBe(true);
    // 掘金保留链接
    expect(adaptPost(getAdapter('juejin'), post).html).toContain('<a href="https://zhin.js.org">');
  });

  it('blocks filling when the title is over the platform limit, and per-platform overrides fix it', () => {
    const bilibili = getAdapter('bilibili');
    const long = { ...post, title: '长'.repeat(51) };
    expect(blockingIssues(adaptPost(bilibili, long))[0].text).toContain('上限 50');
    expect(blockingIssues(adaptPost(bilibili, long, { title: '短标题' }))).toEqual([]);
    expect(adaptPost(bilibili, long, { title: '  ' }).title).toBe(long.title);
  });

  it('uses a per-platform body override verbatim (rules still apply)', () => {
    const a = adaptPost(getAdapter('juejin'), post, { body: '只给掘金的正文' });
    expect(a.markdown).toBe('只给掘金的正文');
    expect(a.probe).toBe('只给掘金的正文');
  });
});

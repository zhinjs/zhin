import { ADAPTERS, getAdapter } from '../adapters/index.js';
import { adaptPost, blockingIssues, defineAdapter, editorUrl, fillContent } from '../core/adapter.js';
import { field } from '../core/schema.js';

const post = {
  title: 'Zhin.js：用 TypeScript 写一次，跑在 20+ 聊天平台的机器人框架',
  summary: '一句话介绍',
  tags: ['TypeScript'],
  keywords: [],
  cover: '',
  body: '介绍，见 [文档](https://zhin.js.org)。\n\n![logo](https://zhin.js.org/logo.png)\n\n```ts\nconst a = 1\n```\n\n最后一段。',
};

describe('platform adapters', () => {
  it('are valid definitions with unique ids and https editors', () => {
    expect(new Set(ADAPTERS.map((a) => a.id)).size).toBe(ADAPTERS.length);
    for (const a of ADAPTERS) expect(editorUrl(a, {}).startsWith('https://')).toBe(true);
  });

  it('rejects broken definitions at load time', () => {
    const base = {
      id: 'x',
      name: 'X',
      brand: ['#000', 'X'],
      login: { kind: 'json', url: 'https://x', test: () => true },
      loginUrl: 'https://x/login',
      editor: 'https://x/write',
      format: 'markdown',
      schema: [field.title(), field.body()],
      fill: { body: { sel: 'textarea', method: 'value' } },
    };
    expect(() => defineAdapter(base)).not.toThrow();
    expect(() => defineAdapter({ ...base, rules: ['nope'] })).toThrow('未知的内容规则');
    expect(() => defineAdapter({ ...base, login: { kind: 'magic' } })).toThrow('未知的登录检查方式');
    expect(() => defineAdapter({ ...base, fill: { ...base.fill, author: { sel: '#a', method: 'value' } } })).toThrow('schema 里没有');
    expect(() => defineAdapter({ ...base, fill: { body: { sel: 'x', method: 'click' } } })).toThrow('写入方式');
  });

  it('builds editor URLs from the login context', () => {
    expect(editorUrl(getAdapter('oschina'), { uid: '42' })).toBe('https://my.oschina.net/u/42/blog/ai-write');
    expect(editorUrl(getAdapter('weixin'), { token: '7' })).toContain('appmsg_edit_v2&action=edit&isNew=1&type=77&token=7');
    expect(getAdapter('weixin').login.loggedIn.exec('https://mp.weixin.qq.com/cgi-bin/home?t=home/index&token=123')?.groups?.token).toBe('123');
    expect(getAdapter('weixin').login.loggedIn.test('https://mp.weixin.qq.com/')).toBe(false);
  });

  it('reads OSChina login and user id from its user API', () => {
    const { test, ctx } = getAdapter('oschina').login;
    const json = { success: true, result: { userId: 4103059 } };
    expect(test(json)).toBe(true);
    expect(ctx(json)).toEqual({ uid: '4103059' });
    expect(test({ success: false, code: 401 })).toBe(false);
  });

  it('tells cnblogs "blog not opened yet" apart from logged out', () => {
    const { test } = getAdapter('cnblogs').login;
    expect(test({ userId: 'x', blogApp: null })).toBe('setup');
    expect(test({ userId: 'x', blogApp: 'me' })).toBe('logged-in');
    expect(test({})).toBe('logged-out');
  });

  it('applies platform rules: WeChat drops external links but keeps images, and uses scrollable code blocks', () => {
    const a = adaptPost(getAdapter('weixin'), post);
    expect(a.markdown).toContain('文档（zhin.js.org）');
    expect(a.markdown).toContain('![logo](https://zhin.js.org/logo.png)');
    expect(a.html).not.toContain('<a ');
    expect(a.html).toContain('<img src="https://zhin.js.org/logo.png"');
    expect(a.html).toContain('overflow-x:auto');
    expect(a.issues.some((i) => i.text.includes('1 个站外链接'))).toBe(true);
    expect(adaptPost(getAdapter('juejin'), post).html).toContain('<a href="https://zhin.js.org">');
  });

  it('blocks filling when an editor field breaks the schema; per-platform overrides fix it', () => {
    const bilibili = getAdapter('bilibili');
    const long = { ...post, title: '长'.repeat(51) };
    expect(blockingIssues(adaptPost(bilibili, long))[0]).toMatchObject({ key: 'title', level: 'error' });
    expect(blockingIssues(adaptPost(bilibili, long, { title: '短标题' }))).toEqual([]);
    expect(adaptPost(bilibili, long, { title: '  ' }).values.title).toBe(long.title);
  });

  it('only warns for fields filled in the publish dialog', () => {
    const juejin = getAdapter('juejin');
    const a = adaptPost(juejin, { ...post, summary: '长'.repeat(120), tags: [] });
    expect(blockingIssues(a)).toEqual([]);
    expect(a.issues.filter((i) => i.key === 'summary' || i.key === 'tags').map((i) => i.level)).toEqual(['warn', 'warn']);
  });

  it('platform-only fields do not inherit from the common post', () => {
    const weixin = getAdapter('weixin');
    expect(adaptPost(weixin, { ...post, author: 'x' }).values.author).toBe('');
    expect(adaptPost(weixin, post, { author: '凉菜' }).values.author).toBe('凉菜');
  });

  it('sends only editor-side fields to the page, with head and tail probes', () => {
    const weixin = getAdapter('weixin');
    const content = fillContent(weixin, adaptPost(weixin, post, { author: '凉菜' }));
    expect(Object.keys(content.values).sort()).toEqual(['author', 'summary', 'title']);
    expect(content.probe).toBe('介绍，见 文档（zhin.js.');
    expect(content.probeEnd.endsWith('最后一段。')).toBe(true);
  });
});

/**
 * 个人博客 blog.liucl.cn：后台是 Markdown 文本框。登录态（GitHub token）只存在登录那个标签页的 sessionStorage 里，
 * 所以登录检查要看已打开的博客标签页，填写时也复用那个标签页。标题、标签在点「发布」后填。
 */
export default {
  id: 'blog',
  name: '个人博客',
  brand: ['#5b5fe0', '凉'],
  home: 'https://blog.liucl.cn/',
  login: { kind: 'tab', match: 'https://blog.liucl.cn/*', key: 'github_access_token' },
  loginUrl: 'https://blog.liucl.cn/admin',
  editor: 'https://blog.liucl.cn/admin/posts/add',
  reuseTab: true,
  limits: {},
  fields: { tags: 'publish' },
  rules: [],
  fill: {
    body: { sel: 'textarea', method: 'value' },
    publish: '发布',
  },
  notes: ['编辑页没有标题框，标题在发布时填'],
  verified: true,
};

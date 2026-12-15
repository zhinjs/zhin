/**
 * 博客园：账号已登录但博客还没开通（申请审核中）。开通后优先走 MetaWeblog 流水线（scripts/promote/cnblogs.mjs）。
 */
export default {
  id: 'cnblogs',
  name: '博客园',
  brand: ['#2a6fb6', '博'],
  home: 'https://www.cnblogs.com/',
  // 已登录返回 userId；blogApp 为空表示博客还没开通。
  login: {
    kind: 'json',
    url: 'https://account.cnblogs.com/api/user/info',
    test: (j) => (!j?.userId ? 'logged-out' : j.blogApp ? 'logged-in' : 'setup'),
  },
  loginUrl: 'https://account.cnblogs.com/signin',
  setupUrl: 'https://account.cnblogs.com/blog-apply',
  editor: 'https://i.cnblogs.com/posts/edit',
  limits: { title: [1, 100] },
  fields: { tags: 'publish' },
  rules: [],
  fill: null,
  notes: ['博客开通后改走 MetaWeblog 接口自动发，不用浏览器填写'],
  verified: false,
};

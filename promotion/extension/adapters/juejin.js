/** 掘金：Markdown 编辑器（bytemd + CodeMirror 5）；摘要、分类、标签在点「发布」后的面板里填。 */
export default {
  id: 'juejin',
  name: '掘金',
  brand: ['#1e80ff', '掘'],
  home: 'https://juejin.cn/',
  login: { kind: 'json', url: 'https://api.juejin.cn/user_api/v1/user/get', test: (j) => j?.err_no === 0 && !!j?.data?.user_id },
  loginUrl: 'https://juejin.cn/login',
  // 每次打开都会新建一篇草稿；已有本扩展打开的标签页时复用它。
  editor: 'https://juejin.cn/editor/drafts/new',
  // 标题框 maxlength=80，发布面板摘要 0/100（2026-12-15 在已登录账号上看到）。
  limits: { title: [1, 80], summary: [0, 100], tags: [1] },
  fields: { summary: 'publish', tags: 'publish' },
  rules: [],
  fill: {
    title: { sel: 'input.title-input', method: 'value' },
    body: { sel: '.bytemd .CodeMirror', method: 'codemirror' },
    publish: '发布',
  },
  notes: ['发布面板里还要选分类、加标签、填摘要'],
  verified: true,
};

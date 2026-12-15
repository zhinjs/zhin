/** CSDN：Markdown 编辑器（contenteditable 的 pre），标题 5~100 字；标签、分类、摘要在「发布文章」弹窗里。 */
export default {
  id: 'csdn',
  name: 'CSDN',
  brand: ['#fc5531', 'C'],
  home: 'https://www.csdn.net/',
  // 未登录时返回 {"code":40001,"msg":"登陆信息错误..."}。
  login: { kind: 'json', url: 'https://g-api.csdn.net/community/personal-api/v1/get-personal-info', test: (j) => j?.code === 200 },
  loginUrl: 'https://passport.csdn.net/login',
  editor: 'https://editor.csdn.net/md/',
  limits: { title: [5, 100], tags: [1] },
  fields: { summary: 'publish', tags: 'publish' },
  rules: [],
  fill: {
    // 打开时会弹「模版库」，标题框被挡住但能写入，草稿会保存标题。
    title: { sel: 'input.article-bar__title', method: 'value' },
    body: { sel: 'pre.editor__inner', method: 'insert-text' },
    publish: '发布文章',
  },
  notes: ['发布弹窗里要选文章类型（原创）、加标签'],
  verified: true,
};

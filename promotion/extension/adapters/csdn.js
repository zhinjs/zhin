import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/** CSDN：Markdown 编辑器（contenteditable 的 pre），标题 5~100 字；标签、分类、摘要在「发布文章」弹窗里。 */
export default defineAdapter({
  id: 'csdn',
  name: 'CSDN',
  brand: ['#fc5531', 'C'],
  home: 'https://www.csdn.net/',
  // 未登录时返回 {"code":40001,"msg":"登陆信息错误..."}。
  login: { kind: 'json', url: 'https://g-api.csdn.net/community/personal-api/v1/get-personal-info', test: (j) => j?.code === 200 },
  loginUrl: 'https://passport.csdn.net/login',
  editor: 'https://editor.csdn.net/md/',
  format: 'markdown',
  schema: [
    field.title({ min: 5, max: 100 }),
    field.summary({ hint: '发布弹窗里填，不填取正文开头' }),
    field.tags({ minItems: 1, hint: '发布弹窗里添加' }),
    field.body(),
  ],
  rules: [],
  fill: {
    // 打开时会弹「模版库」，标题框被挡住但能写入，草稿会保存标题。
    title: { sel: 'input.article-bar__title', method: 'value' },
    body: { sel: 'pre.editor__inner', method: 'insert-text' },
    publish: '发布文章',
  },
  notes: ['发布弹窗里要选文章类型（原创）'],
  verified: true,
});

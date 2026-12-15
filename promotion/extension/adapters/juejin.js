import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/** 掘金：Markdown 编辑器（bytemd + CodeMirror 5）；摘要、分类、标签在点「发布」后的面板里填。 */
export default defineAdapter({
  id: 'juejin',
  name: '掘金',
  brand: ['#1e80ff', '掘'],
  home: 'https://juejin.cn/',
  login: { kind: 'json', url: 'https://api.juejin.cn/user_api/v1/user/get', test: (j) => j?.err_no === 0 && !!j?.data?.user_id },
  loginUrl: 'https://juejin.cn/login',
  editor: 'https://juejin.cn/editor/drafts/new',
  format: 'markdown',
  // 标题框 maxlength=80，发布面板摘要 0/100（2026-12-15 在已登录账号上看到）。
  schema: [
    field.title({ max: 80 }),
    field.summary({ max: 100, hint: '发布面板里填' }),
    field.tags({ minItems: 1, hint: '发布面板里选，还要选一个分类' }),
    field.cover({ hint: '可选，发布面板里上传' }),
    field.body(),
  ],
  rules: [],
  fill: {
    title: { sel: 'input.title-input', method: 'value' },
    body: { sel: '.bytemd .CodeMirror', method: 'codemirror' },
    publish: '发布',
  },
  notes: [],
  verified: true,
});

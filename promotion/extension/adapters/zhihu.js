import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/** 知乎专栏：Draft.js 富文本编辑器，粘贴 HTML；话题在发布设置里选。 */
export default defineAdapter({
  id: 'zhihu',
  name: '知乎专栏',
  brand: ['#1772f6', '知'],
  home: 'https://www.zhihu.com/',
  login: { kind: 'json', url: 'https://www.zhihu.com/api/v4/me', test: (j) => !!j?.id },
  loginUrl: 'https://www.zhihu.com/signin',
  editor: 'https://zhuanlan.zhihu.com/write',
  format: 'html',
  // 标题框提示「最多 100 个字」。
  schema: [
    field.title({ max: 100 }),
    field.tags({ label: '话题', hint: '发布设置里添加' }),
    field.cover({ hint: '可选，编辑页顶部上传' }),
    field.body(),
  ],
  rules: [],
  fill: {
    title: { sel: 'textarea[placeholder*="标题"]', method: 'value' },
    body: { sel: '.public-DraftEditor-content', method: 'paste-html' },
    publish: '发布',
  },
  notes: ['站外链接会被知乎改成跳转链接'],
  verified: true,
});

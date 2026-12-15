import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/** 思否：Markdown 编辑器（CodeMirror 5），发布前必须加标签。 */
export default defineAdapter({
  id: 'segmentfault',
  name: '思否',
  brand: ['#009a61', '思'],
  home: 'https://segmentfault.com/',
  // /gateway 接口会回 403「非法请求」；账号设置页登录后标题是「账号设置 - SegmentFault 思否」，未登录会跳登录页。
  login: { kind: 'html', url: 'https://segmentfault.com/user/settings', loggedIn: /<title>[^<]*账号设置/ },
  loginUrl: 'https://segmentfault.com/user/login',
  // 直接打开 /write 会先跳「如何写文章」说明页，带 freshman=1 才进编辑器。
  editor: 'https://segmentfault.com/write?freshman=1',
  format: 'markdown',
  schema: [field.title({ max: 100 }), field.tags({ minItems: 1, hint: '编辑页下方添加，至少一个' }), field.body()],
  rules: [],
  fill: {
    title: { sel: '#title', method: 'value' },
    body: { sel: '.CodeMirror', method: 'codemirror' },
    publish: '提交',
  },
  notes: [],
  verified: true,
});

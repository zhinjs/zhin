import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/**
 * 微信公众号：编辑器地址要带登录 token（从登录检查的跳转地址里拿，只用来打开公众号自己的编辑器）。
 * 正文用编辑器自己的 JSAPI（mp_editor_set_content）写入，模拟粘贴不生效。
 */
export default defineAdapter({
  id: 'weixin',
  name: '微信公众号',
  brand: ['#07c160', '公'],
  home: 'https://mp.weixin.qq.com/',
  // 已登录时首页跳到 /cgi-bin/home?...&token=<数字>，未登录停在扫码登录页。
  login: { kind: 'redirect', url: 'https://mp.weixin.qq.com/', loggedIn: /\/cgi-bin\/.*[?&]token=(?<token>\d+)/ },
  loginUrl: 'https://mp.weixin.qq.com/',
  editor: (ctx) =>
    ctx.token
      ? `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&token=${ctx.token}&lang=zh_CN`
      : 'https://mp.weixin.qq.com/',
  format: 'html',
  // 编辑页计数器：标题 0/64、作者 0/8、摘要 0/120。
  schema: [
    field.title({ max: 64 }),
    field.text('author', '作者', { max: 8, hint: '可不填' }),
    field.summary({ where: 'editor', max: 120, hint: '不填时公众号取正文开头' }),
    field.cover({ required: true, hint: '发表前必须上传封面，扩展不上传图片' }),
    field.body(),
  ],
  rules: ['strip-links', 'weixin-code'],
  fill: {
    title: [
      { sel: '.title-editor__input .ProseMirror', method: 'insert-text' },
      { sel: '#title', method: 'value' },
    ],
    author: { sel: '#author', method: 'value' },
    summary: { sel: '#js_description', method: 'value' },
    body: { sel: '.rich_media_content .ProseMirror', method: 'weixin-api' },
    publish: '发表',
  },
  notes: ['发表前决定是否声明原创'],
  verified: true,
});

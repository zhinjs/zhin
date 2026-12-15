/**
 * 微信公众号：编辑器地址要带登录 token（从登录检查的跳转地址里拿）。
 * 正文用编辑器自己的 JSAPI（mp_editor_set_content）写入，模拟粘贴不生效。
 */
export default {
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
  // 标题 64 字；摘要框 0/120。
  limits: { title: [1, 64], summary: [0, 120] },
  fields: { summary: 'editor' },
  rules: ['strip-links', 'weixin-code'],
  fill: {
    title: [
      { sel: '.title-editor__input .ProseMirror', method: 'insert-text' },
      { sel: '#title', method: 'value' },
    ],
    summary: { sel: '#js_description', method: 'value' },
    body: { sel: '.rich_media_content .ProseMirror', method: 'weixin-api' },
    publish: '发表',
  },
  notes: ['发表前要上传封面图，并决定是否声明原创'],
  verified: true,
};

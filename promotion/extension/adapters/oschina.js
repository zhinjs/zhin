/** 开源中国：「智写平台」tiptap 富文本编辑器，粘贴 HTML。编辑器地址带用户 id，从登录检查的跳转地址里拿。 */
export default {
  id: 'oschina',
  name: '开源中国',
  brand: ['#2dbe60', 'O'],
  home: 'https://www.oschina.net/',
  // 已登录时 my.oschina.net 跳到 /u/<id>/，未登录停在原地。
  login: { kind: 'redirect', url: 'https://my.oschina.net/', loggedIn: /\/u\/(?<uid>\d+)/ },
  loginUrl: 'https://www.oschina.net/home/login',
  editor: (ctx) => (ctx.uid ? `https://my.oschina.net/u/${ctx.uid}/blog/ai-write` : 'https://my.oschina.net/'),
  limits: { title: [1, 100] },
  fields: { tags: 'publish' },
  rules: [],
  fill: {
    title: { sel: 'input[placeholder="请输入文章标题"]', method: 'value' },
    body: { sel: '.tiptap.ProseMirror', method: 'paste-html' },
    publish: '发布文章',
  },
  notes: [],
  verified: true,
};

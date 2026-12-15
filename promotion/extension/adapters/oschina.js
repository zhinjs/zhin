import { defineAdapter } from '../core/adapter.js';
import { field } from '../core/schema.js';

/** 开源中国：「智写平台」tiptap 富文本编辑器，粘贴 HTML。编辑器地址带用户 id，从登录检查的用户接口里拿。 */
export default defineAdapter({
  id: 'oschina',
  name: '开源中国',
  brand: ['#2dbe60', 'O'],
  home: 'https://www.oschina.net/',
  // my.oschina.net 登录后跳到 /u/<id>/ 是页面脚本做的，后台请求看不到；改用页面自己调用的用户接口。
  login: {
    kind: 'json',
    url: 'https://apiv1.oschina.net/oschinapi/user/myDetails',
    test: (j) => j?.success === true && !!j?.result?.userId,
    ctx: (j) => ({ uid: String(j.result.userId) }),
  },
  loginUrl: 'https://www.oschina.net/home/login',
  editor: (ctx) => (ctx.uid ? `https://my.oschina.net/u/${ctx.uid}/blog/ai-write` : 'https://my.oschina.net/'),
  format: 'html',
  // 标题框 maxlength=100。
  schema: [field.title({ max: 100 }), field.tags({ hint: '发布时选' }), field.body()],
  rules: [],
  fill: {
    title: { sel: 'input[placeholder="请输入文章标题"]', method: 'value' },
    body: { sel: '.tiptap.ProseMirror', method: 'paste-html' },
    publish: '发布文章',
  },
  notes: [],
  verified: true,
});

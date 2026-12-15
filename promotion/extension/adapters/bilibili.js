/** B 站专栏：编辑器在同源 iframe（/york/read-editor）里，tiptap 富文本，粘贴 HTML。 */
export default {
  id: 'bilibili',
  name: 'B 站专栏',
  brand: ['#fb7299', 'B'],
  home: 'https://www.bilibili.com/',
  login: { kind: 'json', url: 'https://api.bilibili.com/x/web-interface/nav', test: (j) => j?.data?.isLogin === true },
  loginUrl: 'https://passport.bilibili.com/login',
  editor: 'https://member.bilibili.com/platform/upload/text/new-edit',
  frame: '/york/read-editor',
  // 标题框 maxlength=50，提示「建议 30 字以内」。
  limits: { title: [1, 50] },
  fields: { tags: 'publish' },
  rules: ['strip-links'],
  fill: {
    title: { sel: 'textarea.title-input__inner', method: 'value' },
    body: { sel: '.ProseMirror', method: 'paste-html' },
    publish: '发布',
  },
  notes: ['标题建议 30 字以内；发布设置里选分区、加标签'],
  verified: true,
};

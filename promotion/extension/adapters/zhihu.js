/** 知乎专栏：Draft.js 富文本编辑器，粘贴 HTML；话题在发布设置里选。 */
export default {
  id: 'zhihu',
  name: '知乎专栏',
  brand: ['#1772f6', '知'],
  home: 'https://www.zhihu.com/',
  login: { kind: 'json', url: 'https://www.zhihu.com/api/v4/me', test: (j) => !!j?.id },
  loginUrl: 'https://www.zhihu.com/signin',
  editor: 'https://zhuanlan.zhihu.com/write',
  // 标题框提示「最多 100 个字」。
  limits: { title: [1, 100] },
  fields: { tags: 'publish' },
  rules: [],
  fill: {
    title: { sel: 'textarea[placeholder*="标题"]', method: 'value' },
    body: { sel: '.public-DraftEditor-content', method: 'paste-html' },
    publish: '发布',
  },
  notes: ['站外链接会被知乎改成跳转链接；发布时添加话题'],
  verified: true,
};

/**
 * 各平台的登录检查和编辑器入口。
 *
 * loginCheck：带 Cookie 请求一个需要登录的地址，判断是否已登录。
 *   - kind 'redirect'：最终地址里出现登录页关键字即视为未登录；
 *   - kind 'json'：返回 JSON，由 loggedIn(json) 判断；
 *   - kind 'manual'：页面总是返回 200、没有可靠的检查地址，需要打开编辑器确认。
 * editor：发文编辑器地址。verified 为 false 的条目还没在已登录账号上实测过。
 */
export const LOGIN_MARKERS = ['signin', 'login', 'passport', '/sign_in', 'account.cnblogs.com'];

export const PLATFORMS = [
  {
    id: 'juejin',
    name: '掘金',
    loginCheck: { kind: 'json', url: 'https://api.juejin.cn/user_api/v1/user/get', loggedIn: (j) => j?.err_no === 0 && !!j?.data?.user_id },
    editor: 'https://juejin.cn/editor/drafts/new',
    verified: false,
  },
  {
    id: 'zhihu',
    name: '知乎专栏',
    loginCheck: { kind: 'json', url: 'https://www.zhihu.com/api/v4/me', loggedIn: (j) => !!j?.id },
    editor: 'https://zhuanlan.zhihu.com/write',
    verified: false,
  },
  {
    id: 'csdn',
    name: 'CSDN',
    loginCheck: { kind: 'manual' },
    editor: 'https://editor.csdn.net/md/',
    verified: false,
  },
  {
    id: 'segmentfault',
    name: '思否',
    loginCheck: { kind: 'manual' },
    // 先跳到「如何写文章」说明页，需点「我已知晓，继续撰写」才进编辑器。
    editor: 'https://segmentfault.com/write',
    verified: false,
  },
  {
    id: 'cnblogs',
    name: '博客园',
    loginCheck: { kind: 'redirect', url: 'https://i.cnblogs.com/posts' },
    editor: 'https://i.cnblogs.com/posts/edit',
    verified: false,
  },
  {
    id: 'oschina',
    name: '开源中国',
    loginCheck: { kind: 'manual' },
    editor: 'https://my.oschina.net/',
    verified: false,
  },
  {
    id: 'blog',
    name: '个人博客 blog.liucl.cn',
    loginCheck: { kind: 'manual' },
    editor: 'https://blog.liucl.cn/admin/posts/add',
    verified: false,
  },
  {
    id: 'bilibili',
    name: 'B 站专栏',
    loginCheck: { kind: 'json', url: 'https://api.bilibili.com/x/web-interface/nav', loggedIn: (j) => j?.data?.isLogin === true },
    editor: 'https://member.bilibili.com/platform/upload/text/new-edit',
    verified: false,
  },
  {
    id: 'weixin',
    name: '微信公众号',
    loginCheck: { kind: 'manual' },
    editor: 'https://mp.weixin.qq.com/',
    verified: false,
  },
];

/** 按最终地址判断是否被重定向到了登录页。 */
export function looksLikeLoginPage(url) {
  const lower = String(url).toLowerCase();
  return LOGIN_MARKERS.some((m) => lower.includes(m));
}

/** 拆出推广稿的 front matter 标题和正文。 */
export function parsePost(text) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error('推广稿缺少带 title 的 front matter');
  let title = /^title:\s*(.+)$/m.exec(m[1])?.[1].trim();
  const quoted = title && /^(['"])([\s\S]*)\1$/.exec(title);
  if (quoted) title = quoted[2].trim();
  if (!title) throw new Error('front matter 里没有 title');
  // 草稿备注用 HTML 注释写在正文开头，发布前去掉；只去掉开头的注释，正文（含代码块）不动。
  // 正文只写进剪贴板，不会当 HTML 渲染；循环到不再变化，避免拼接出新的注释开头。
  let body = m[2];
  let previous;
  do {
    previous = body;
    body = body.replace(/^\s*<!--[\s\S]*?-->/, '');
  } while (body !== previous);
  return { title, body: body.trim() };
}

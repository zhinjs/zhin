/**
 * 各平台的登录检查和编辑器入口。
 *
 * loginCheck：带 Cookie 请求一个需要登录的地址，判断是否已登录。
 *   - kind 'redirect'：最终地址里出现登录页关键字即视为未登录；
 *   - kind 'json'：返回 JSON，由 loggedIn(json) 判断；
 *   - kind 'manual'：页面总是返回 200、没有可靠的检查地址，需要打开编辑器确认。
 * editor：发文编辑器地址。verified 为 false 的条目还没在已登录账号上实测过。
 * fill：编辑器结构（2026-12-15 在维护者已登录的 Chrome 里只读查看得到）：
 *   - title：标题输入框选择器；
 *   - body.kind：'codemirror'（CodeMirror 5 实例 setValue）、'textarea'、'insert-text'（contenteditable 里 insertText）、
 *     'paste-html'（富文本编辑器，派发带 HTML 的粘贴事件）；
 *   - publish：发布按钮的文字，只用来确认找得到，扩展不点它。
 * 没有 fill 的平台只填通用标题框，正文走剪贴板。
 */
export const LOGIN_MARKERS = ['signin', 'login', 'passport', '/sign_in', 'account.cnblogs.com'];

export const PLATFORMS = [
  {
    id: 'juejin',
    name: '掘金',
    loginCheck: { kind: 'json', url: 'https://api.juejin.cn/user_api/v1/user/get', loggedIn: (j) => j?.err_no === 0 && !!j?.data?.user_id },
    editor: 'https://juejin.cn/editor/drafts/new',
    fill: { title: 'input.title-input', body: { kind: 'codemirror', sel: '.bytemd .CodeMirror' }, publish: '发布' },
    verified: true,
  },
  {
    id: 'zhihu',
    name: '知乎专栏',
    loginCheck: { kind: 'json', url: 'https://www.zhihu.com/api/v4/me', loggedIn: (j) => !!j?.id },
    editor: 'https://zhuanlan.zhihu.com/write',
    fill: { title: 'textarea[placeholder*="标题"]', body: { kind: 'paste-html', sel: '.public-DraftEditor-content' }, publish: '发布' },
    verified: true,
  },
  {
    id: 'csdn',
    name: 'CSDN',
    loginCheck: { kind: 'manual' },
    editor: 'https://editor.csdn.net/md/',
    // 打开时会弹「模版库」，不影响填稿；标题框在弹窗下不可见，但写入后草稿会保存标题。
    fill: { title: 'input.article-bar__title', body: { kind: 'insert-text', sel: 'pre.editor__inner' }, publish: '发布文章' },
    verified: true,
  },
  {
    id: 'segmentfault',
    name: '思否',
    loginCheck: { kind: 'manual' },
    // 直接打开 /write 会先跳「如何写文章」说明页，带 freshman=1 才进编辑器。
    editor: 'https://segmentfault.com/write?freshman=1',
    fill: { title: '#title', body: { kind: 'codemirror', sel: '.CodeMirror' }, publish: '提交' },
    verified: true,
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
    name: '个人博客',
    loginCheck: { kind: 'manual' },
    editor: 'https://blog.liucl.cn/admin/posts/add',
    fill: { title: null, body: { kind: 'textarea', sel: 'textarea' }, publish: '发布' },
    verified: false,
  },
  {
    id: 'bilibili',
    name: 'B 站专栏',
    loginCheck: { kind: 'json', url: 'https://api.bilibili.com/x/web-interface/nav', loggedIn: (j) => j?.data?.isLogin === true },
    editor: 'https://member.bilibili.com/platform/upload/text/new-edit',
    // 编辑器在同源 iframe（/york/read-editor）里，注入时覆盖所有 frame。
    fill: { title: 'textarea.title-input__inner', body: { kind: 'paste-html', sel: '.ProseMirror' }, publish: '发布' },
    verified: true,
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

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s（(：:，,])(https?:\/\/[^\s<)）]+)/g, '$1<a href="$2">$2</a>');
}

/**
 * 推广稿用到的 Markdown 子集转成 HTML，给富文本编辑器（知乎、B 站）粘贴用：
 * 标题、段落、引用、无序/有序列表、代码块、行内代码、加粗、链接。
 */
export function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```(\w*)/.exec(line);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      const lang = fence[1] ? ` class="language-${fence[1]}"` : '';
      out.push(`<pre><code${lang}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''))}</li>`);
        i++;
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote><p>${inline(quote.join(' '))}</p></blockquote>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('');
}

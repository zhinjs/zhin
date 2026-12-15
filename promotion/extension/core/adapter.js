/**
 * 平台适配器：每个平台一份定义，说明怎么检查登录、去哪写、内容要怎么改、编辑器里哪些框怎么填。
 *
 * {
 *   id, name, brand: [颜色, 首字], home,
 *   login:   { kind: 'json', url, test(json) → 'logged-in' | 'logged-out' | 'setup' | boolean }
 *          | { kind: 'redirect', url, loggedIn: RegExp }       最终地址匹配即已登录，捕获组存进 ctx
 *          | { kind: 'html', url, loggedIn: RegExp }           页面文本匹配即已登录
 *          | { kind: 'tab', match: 'https://x/*', key }        登录态只在某个标签页的 sessionStorage 里
 *          | { kind: 'none' }
 *   loginUrl,                                    未登录时「去登录」打开的地址
 *   editor: string | (ctx) => string,           编辑器地址；ctx 是登录检查拿到的信息（如用户 id）
 *   reuseTab?: true,                            复用已打开的标签页（博客的登录态只在那个标签页里）
 *   frame?: string,                             编辑器在同源 iframe 里时，iframe 地址里的特征串
 *   limits: { title?: [min, max], summary?: [min, max], tags?: [min, max] },
 *   fields: { summary?: 'editor' | 'publish', tags?: 'editor' | 'publish' }  这些字段在编辑页还是发布弹窗里填
 *   rules: ['strip-links' | 'strip-images' | 'weixin-code'],  内容合规改写
 *   fill: { title?: Target | Target[], summary?: Target, body: Target, publish?: string },
 *   notes: string[],                            发布时要人工处理的事项
 *   verified: boolean,                          是否在已登录账号上实测过填写
 * }
 * Target = { sel, method: 'value' | 'insert-text' | 'codemirror' | 'paste-html' | 'weixin-api', format?: 'markdown' | 'html' }
 */
import { countLinks, linksToText, markdownToHtml, plainText, stripImages } from './markdown.js';

export const RULE_TEXT = {
  'strip-links': '站外链接改成纯文本（文字（地址））',
  'strip-images': '去掉图片',
  'weixin-code': '代码块改成公众号可横向滚动的样式，换行保留',
};

function len(text) {
  return [...String(text ?? '')].length;
}

/**
 * 按平台规则改写稿件，并给出合规提示。
 * @param adapter 平台适配器
 * @param post 通用稿件
 * @param override 该平台单独改过的字段（空值表示沿用通用稿件）
 * @returns {{ title, summary, tags, keywords, markdown, html, probe, issues: {level: 'error'|'warn'|'info', text}[] }}
 */
export function adaptPost(adapter, post, override = {}) {
  const pick = (key) => {
    const v = override?.[key];
    return v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length) ? post[key] : v;
  };
  const title = String(pick('title') ?? '').trim();
  const summary = String(pick('summary') ?? '').trim();
  const tags = [...(pick('tags') ?? [])];
  const keywords = [...(pick('keywords') ?? [])];
  let markdown = String(pick('body') ?? '');
  const issues = [];
  const rules = adapter.rules ?? [];

  if (rules.includes('strip-images')) {
    const { text, count } = stripImages(markdown);
    markdown = text;
    if (count) issues.push({ level: 'info', text: `去掉了 ${count} 张图片（${adapter.name}不支持外链图片，需要的话发布前手动上传）` });
  }
  if (rules.includes('strip-links')) {
    const { links } = countLinks(markdown);
    markdown = linksToText(markdown);
    if (links) issues.push({ level: 'info', text: `${links} 个站外链接改成了纯文本（${adapter.name}不允许站外链接）` });
  }
  if (rules.includes('weixin-code') && /^```/m.test(markdown)) {
    issues.push({ level: 'info', text: '代码块改成了可横向滚动的样式，避免公众号「内容结构检测」拦截' });
  }

  // 编辑页里要填的字段超限会被编辑器截断，算 error、不让填；发布弹窗里才填的字段只提醒。
  const check = (label, value, range, level = 'error') => {
    if (!range) return;
    const [min, max] = range;
    const n = len(value);
    if (max && n > max) issues.push({ level, text: `${label} ${n} 字，超过${adapter.name}上限 ${max} 字` });
    else if (min && n < min) issues.push({ level, text: `${label} ${n} 字，${adapter.name}至少 ${min} 字` });
  };
  const limits = adapter.limits ?? {};
  if (!title) issues.push({ level: 'error', text: '没有标题' });
  else check('标题', title, limits.title);
  if (adapter.fields?.summary) check('摘要', summary, limits.summary, adapter.fields.summary === 'editor' ? 'error' : 'warn');
  if (limits.tags) {
    const [min, max] = limits.tags;
    if (tags.length < min) issues.push({ level: 'warn', text: `标签 ${tags.length} 个，${adapter.name}发布时至少要 ${min} 个` });
    if (max && tags.length > max) issues.push({ level: 'warn', text: `标签 ${tags.length} 个，${adapter.name}最多 ${max} 个，多出的发布时不会填` });
  }
  if (!markdown.trim()) issues.push({ level: 'error', text: '正文是空的' });
  if (adapter.fields?.summary === 'publish' && summary) issues.push({ level: 'info', text: '摘要在发布弹窗里填，扩展不点发布，发布时复制过去' });
  if (adapter.fields?.tags === 'publish' && tags.length) issues.push({ level: 'info', text: '标签在发布弹窗里选，发布时按上面的列表填' });
  for (const note of adapter.notes ?? []) issues.push({ level: 'warn', text: note });
  if (!adapter.verified) issues.push({ level: 'warn', text: '这个平台的自动填写还没在已登录账号上实测过' });

  const html = markdownToHtml(markdown, { codeBlock: rules.includes('weixin-code') ? 'weixin' : 'default' });
  // 填完后用正文开头一段文字确认编辑器里真的有内容。
  const probe = plainText(markdown).slice(0, 16);
  return { title, summary, tags, keywords, markdown, html, probe, issues };
}

/** 有 error 级别问题时不允许填写（例如标题超长，填进去会被编辑器截断）。 */
export function blockingIssues(adapted) {
  return adapted.issues.filter((i) => i.level === 'error');
}

export function editorUrl(adapter, ctx = {}) {
  return typeof adapter.editor === 'function' ? adapter.editor(ctx) : adapter.editor;
}

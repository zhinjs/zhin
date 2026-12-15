/**
 * 平台适配器：每个平台一份定义（adapters/*.js），说明怎么检查登录、去哪写、要填哪些字段、内容要怎么改、编辑器里哪些框怎么填。
 *
 * {
 *   id, name, brand: [颜色, 首字], home,
 *   login:   登录检查策略（core/login.js 注册表）：
 *            { kind: 'json', url, test(json) → 'logged-in' | 'logged-out' | 'setup' | boolean, ctx?(json) → {...} }
 *          | { kind: 'redirect', url, loggedIn: RegExp }       最终地址匹配即已登录，命名捕获组存进 ctx
 *          | { kind: 'html', url, loggedIn: RegExp }           页面源码匹配即已登录
 *          | { kind: 'tab', match: 'https://x/*', key }        登录态只在某个标签页的 sessionStorage 里
 *   loginUrl, setupUrl?,                         「去登录」「去开通」打开的地址
 *   editor: string | (ctx) => string,           编辑器地址；ctx 是登录检查拿到的信息（如用户 id）
 *   reuseTab?: true,                            复用已登录的标签页（博客的登录态只在那个标签页里）
 *   frame?: string,                             编辑器在同源 iframe 里时，iframe 地址里的特征串
 *   format: 'markdown' | 'html',                正文以什么形式进编辑器
 *   schema: Field[],                            这个平台要填的字段和限制（core/schema.js），发布台按它渲染表单、做检查
 *   rules: string[],                            内容合规规则名（core/rules.js 注册表）
 *   transform?({ markdown, values }) → { markdown?, issues? },  平台独有、无法复用的改写
 *   fill: { body: Target, publish?: string, [字段 key]: Target | Target[] },
 *   notes: string[],                            发布时要人工处理的事项
 *   verified: boolean,                          是否在已登录账号上实测过填写
 * }
 * Target = { sel, method: 'value' | 'insert-text' | 'codemirror' | 'paste-html' | 'weixin-api' }
 */
import { LOGIN_STRATEGIES } from './login.js';
import { markdownToHtml, plainText } from './markdown.js';
import { RULES, applyRules } from './rules.js';
import { validate } from './schema.js';

const FILL_METHODS = ['value', 'insert-text', 'codemirror', 'paste-html', 'weixin-api'];

/**
 * 定义一个平台适配器：校验结构、补默认值。写错字段（未知规则、未知登录策略、fill 引用了 schema 里没有的字段）
 * 在扩展加载时就报错，而不是到填写时才静默失效。
 */
export function defineAdapter(def) {
  const fail = (msg) => {
    throw new Error(`适配器 ${def.id ?? '?'}：${msg}`);
  };
  if (!/^[a-z][a-z0-9-]*$/.test(def.id ?? '')) fail('id 只能用小写字母、数字和连字符');
  if (!def.name) fail('缺少 name');
  if (!LOGIN_STRATEGIES[def.login?.kind]) fail(`未知的登录检查方式 ${def.login?.kind}`);
  if (!def.loginUrl?.startsWith('https://')) fail('loginUrl 要是 https 地址');
  if (!['markdown', 'html'].includes(def.format)) fail('format 只能是 markdown 或 html');
  if (!Array.isArray(def.schema) || !def.schema.some((f) => f.key === 'body')) fail('schema 里必须有 body');
  for (const r of def.rules ?? []) if (!RULES[r]) fail(`未知的内容规则 ${r}`);
  if (def.fill) {
    const keys = new Set(def.schema.map((f) => f.key));
    for (const [key, target] of Object.entries(def.fill)) {
      if (key === 'publish') continue;
      if (!keys.has(key)) fail(`fill.${key} 在 schema 里没有对应字段`);
      for (const t of Array.isArray(target) ? target : [target]) {
        if (!t?.sel || !FILL_METHODS.includes(t.method)) fail(`fill.${key} 的选择器或写入方式不对`);
      }
    }
    if (!def.fill.body) fail('fill 里必须有 body');
  }
  return Object.freeze({ rules: [], notes: [], verified: false, ...def });
}

export const RULE_TEXT = Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, r.label]));

const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

/**
 * 这个平台最终要用的字段值：平台单独改过的优先，否则沿用通用稿件（平台自有字段不沿用）。
 */
export function platformValues(adapter, post, override = {}) {
  const values = {};
  for (const f of adapter.schema) {
    const own = override?.[f.key];
    const v = !isEmpty(own) ? own : f.shared === false ? (own ?? '') : post[f.key];
    values[f.key] = f.type === 'tags' ? [...(v ?? [])] : String(v ?? '').trim();
  }
  if (typeof values.body === 'string') values.body = String(!isEmpty(override?.body) ? override.body : post.body ?? '');
  return values;
}

/**
 * 按平台规则改写稿件，并给出合规提示。
 * @returns {{ values, markdown, html, probe, probeEnd, issues: {key?: string, level: 'error'|'warn'|'info', text}[] }}
 */
export function adaptPost(adapter, post, override = {}) {
  const values = platformValues(adapter, post, override);
  const issues = validate(adapter.schema, values, adapter.name);
  // 1. 通用规则流水线；2. 平台独有的改写钩子（可选）。
  const ruled = applyRules(adapter.rules ?? [], values.body ?? '', { platform: adapter.name });
  issues.push(...ruled.issues);
  let markdown = ruled.markdown;
  if (adapter.transform) {
    const out = adapter.transform({ markdown, values });
    markdown = out.markdown ?? markdown;
    issues.push(...(out.issues ?? []));
  }
  for (const note of adapter.notes ?? []) issues.push({ level: 'warn', text: note });
  if (!adapter.verified) issues.push({ level: 'warn', text: '这个平台的自动填写还没在已登录账号上实测过' });

  const html = markdownToHtml(markdown, { codeBlock: ruled.render.codeBlock ?? 'default' });
  // 填完后用正文开头和结尾各一小段文字确认编辑器里是这次的内容（富文本编辑器读不回原文，只能比对文字）。
  const text = plainText(markdown);
  const probe = text.slice(0, 16);
  const probeEnd = text.length > 16 ? text.slice(-16) : '';
  return { values, markdown, html, probe, probeEnd, issues };
}

/** 有 error 级别问题时不允许填写（例如标题超长，填进去会被编辑器截断）。 */
export function blockingIssues(adapted) {
  return adapted.issues.filter((i) => i.level === 'error');
}

/** 交给后台填写的内容：只带编辑页里要由扩展填的字段。 */
export function fillContent(adapter, adapted) {
  const values = {};
  for (const f of adapter.schema) if (f.where === 'editor' && f.key !== 'body') values[f.key] = adapted.values[f.key];
  return { values, markdown: adapted.markdown, html: adapted.html, probe: adapted.probe, probeEnd: adapted.probeEnd };
}

export function editorUrl(adapter, ctx = {}) {
  return typeof adapter.editor === 'function' ? adapter.editor(ctx) : adapter.editor;
}

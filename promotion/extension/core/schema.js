/**
 * 平台表单 schema：每个平台适配器用这些字段描述「这个平台要填什么、限制是什么」，
 * 发布台的通用编辑器按 schema 渲染表单，并用同一份 schema 做合规检查。
 *
 * Field = {
 *   key,                         对应稿件字段：title / summary / tags / keywords / cover / body，或平台自有字段（如 author）
 *   label, type,                 'text' | 'textarea' | 'tags' | 'url' | 'markdown' | 'select'
 *   required?, min?, max?,       文本长度（按字计，emoji 算 1 个）
 *   minItems?, maxItems?,        标签个数
 *   options?,                    select 的选项
 *   where: 'editor' | 'publish', 在编辑页里由扩展填，还是在平台的发布弹窗里由人填
 *   hint?,                       表单里的说明
 *   shared?: false,              平台自有字段，不跟随通用稿件
 * }
 */

const len = (s) => [...String(s ?? '')].length;

export const field = {
  title: (o = {}) => ({ key: 'title', label: '标题', type: 'text', required: true, where: 'editor', ...o }),
  summary: (o = {}) => ({ key: 'summary', label: '摘要', type: 'textarea', where: 'publish', ...o }),
  tags: (o = {}) => ({ key: 'tags', label: '标签', type: 'tags', where: 'publish', ...o }),
  keywords: (o = {}) => ({ key: 'keywords', label: '关键字', type: 'tags', where: 'publish', ...o }),
  cover: (o = {}) => ({ key: 'cover', label: '封面图', type: 'url', where: 'publish', ...o }),
  body: (o = {}) => ({ key: 'body', label: '正文', type: 'markdown', required: true, where: 'editor', ...o }),
  text: (key, label, o = {}) => ({ key, label, type: 'text', where: 'editor', shared: false, ...o }),
};

/** 通用稿件的 schema（「通用」页签用）。 */
export const COMMON_SCHEMA = [
  field.title({ hint: '各平台没有单独改时都用这个标题' }),
  field.summary({ where: 'editor', hint: '没写时取正文第一段' }),
  field.tags({ where: 'editor' }),
  field.keywords({ where: 'editor' }),
  field.cover({ where: 'editor', hint: '公众号等平台发布时要用' }),
  field.body(),
];

/** 字段的限制说明，例如「最多 64 字」「1~5 个」。 */
export function describeLimit(f) {
  if (f.type === 'tags') {
    if (f.minItems && f.maxItems) return `${f.minItems}~${f.maxItems} 个`;
    if (f.minItems) return `至少 ${f.minItems} 个`;
    if (f.maxItems) return `最多 ${f.maxItems} 个`;
    return '';
  }
  if (f.min && f.max) return `${f.min}~${f.max} 字`;
  if (f.max) return `最多 ${f.max} 字`;
  if (f.min) return `至少 ${f.min} 字`;
  return '';
}

/**
 * 按 schema 检查取值，返回问题列表。编辑页里要填的字段不合规会被编辑器截断或拒收，算 error、不让填；
 * 发布弹窗里才填的字段只提醒（warn）。
 * @returns {{ key: string, level: 'error' | 'warn', text: string }[]}
 */
export function validate(schema, values, platformName = '') {
  const issues = [];
  for (const f of schema) {
    const v = values[f.key];
    const level = f.where === 'editor' ? 'error' : 'warn';
    const at = platformName ? `${platformName}` : '';
    if (f.type === 'tags') {
      const n = Array.isArray(v) ? v.length : 0;
      if (f.minItems && n < f.minItems) issues.push({ key: f.key, level: 'warn', text: `${f.label} ${n} 个，${at}至少要 ${f.minItems} 个` });
      if (f.maxItems && n > f.maxItems) issues.push({ key: f.key, level: 'warn', text: `${f.label} ${n} 个，${at}最多 ${f.maxItems} 个` });
      continue;
    }
    const n = len(v);
    if (!n) {
      if (f.required) issues.push({ key: f.key, level, text: `${f.label}不能为空` });
      continue;
    }
    if (f.max && n > f.max) issues.push({ key: f.key, level, text: `${f.label} ${n} 字，超过${at}上限 ${f.max} 字` });
    else if (f.min && n < f.min) issues.push({ key: f.key, level, text: `${f.label} ${n} 字，${at}至少 ${f.min} 字` });
    if (f.type === 'url' && !/^https:\/\//.test(String(v))) issues.push({ key: f.key, level: 'warn', text: `${f.label}要是 https 地址` });
  }
  return issues;
}

/**
 * 内容合规规则注册表。每条规则是一个纯函数：输入 Markdown，输出改写后的 Markdown 和给用户看的提示。
 * 适配器在 `rules` 里按名字引用；平台独有、无法复用的改写放在适配器自己的 `transform` 钩子里。
 *
 * Rule = { label, apply(markdown, ctx) → { markdown, issues?: Issue[] }, render?: { codeBlock } }
 * ctx = { platform: 平台名 }
 */
import { countLinks, linksToText, stripImages } from './markdown.js';

export const RULES = {
  'strip-links': {
    label: '站外链接改成纯文本',
    apply(markdown, { platform }) {
      const { links } = countLinks(markdown);
      return {
        markdown: linksToText(markdown),
        issues: links ? [{ key: 'body', level: 'info', text: `${links} 个站外链接会改成纯文本（${platform}不允许站外链接）` }] : [],
      };
    },
  },
  'strip-images': {
    label: '去掉图片',
    apply(markdown, { platform }) {
      const { text, count } = stripImages(markdown);
      return { markdown: text, issues: count ? [{ key: 'body', level: 'info', text: `去掉了 ${count} 张图片（${platform}不支持外链图片）` }] : [] };
    },
  },
  'weixin-code': {
    label: '代码块改成可横向滚动的样式',
    render: { codeBlock: 'weixin' },
    apply(markdown) {
      return {
        markdown,
        issues: /^```/m.test(markdown) ? [{ key: 'body', level: 'info', text: '代码块会改成可横向滚动的样式，避免公众号「内容结构检测」拦截' }] : [],
      };
    },
  },
};

/** 依次套用规则，汇总改写结果、提示和渲染选项。未知规则名直接报错，避免拼写错误被静默忽略。 */
export function applyRules(names, markdown, ctx) {
  const issues = [];
  const render = {};
  let md = markdown;
  for (const name of names) {
    const rule = RULES[name];
    if (!rule) throw new Error(`未知的内容规则：${name}`);
    const out = rule.apply(md, ctx);
    md = out.markdown;
    issues.push(...(out.issues ?? []));
    Object.assign(render, rule.render);
  }
  return { markdown: md, issues, render };
}

import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    toolInvalid: '无效的 URL，需要 http:// 或 https:// 开头',
    invalid: "请提供有效的 HTTP/HTTPS 链接",
    shortened: "短链接: {url}",
    expanded: "原始链接: {url}",
    shortFailed: "缩短失败: {detail}",
    expandFailed: "展开失败: {detail}",
    serviceError: "is.gd 返回 {status}",
    noResult: "缩短服务未返回链接",
    expandError: "无法展开链接 ({status})",
  },
  en: {
    toolInvalid: 'Invalid URL; use http:// or https://',
    invalid: "Provide a valid HTTP or HTTPS URL.",
    shortened: "Short URL: {url}",
    expanded: "Original URL: {url}",
    shortFailed: "Could not shorten the URL: {detail}",
    expandFailed: "Could not expand the URL: {detail}",
    serviceError: "is.gd returned HTTP {status}",
    noResult: "The shortening service did not return a URL.",
    expandError: "Could not expand the URL (HTTP {status})",
  },
});

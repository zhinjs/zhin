/**
 * 稿件：标题、摘要、标签、关键字、封面、正文（Markdown）。
 * 来源可以是带 front matter 的推广稿，也可以是普通 README.md（取第一个一级标题当标题、第一段当摘要）。
 */
import { absolutizeLinks, plainText, stripBadges, stripRawHtml } from './markdown.js';

/** @typedef {{ title: string, summary: string, tags: string[], keywords: string[], cover: string, body: string }} Post */

export function emptyPost() {
  return { title: '', summary: '', tags: [], keywords: [], cover: '', body: '' };
}

function unquote(value) {
  const v = value.trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(v);
  return quoted ? quoted[2].trim() : v;
}

/** 解析 front matter 的简单 YAML：`key: value`、`key: [a, b]`、以及 `key:` 下面的 `- a` 列表。 */
export function parseFrontMatter(yaml) {
  const data = {};
  let listKey;
  for (const raw of yaml.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(raw);
    if (item && listKey) {
      data[listKey].push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw);
    if (!kv) continue;
    const [, key, value] = kv;
    listKey = undefined;
    if (!value.trim()) {
      data[key] = [];
      listKey = key;
    } else if (/^\[.*\]$/.test(value.trim())) {
      data[key] = value.trim().slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else data[key] = unquote(value);
  }
  return data;
}

export function splitList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? '')
    .split(/[,，、\s]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/** 开头的 HTML 注释（草稿备注）去掉；循环到不再变化，避免拼出新的注释开头。正文其余部分不动。 */
function stripLeadingComments(body) {
  let previous;
  do {
    previous = body;
    body = body.replace(/^\s*<!--[\s\S]*?-->/, '');
  } while (body !== previous);
  return body;
}

function firstParagraph(md) {
  let inCode = false;
  const para = [];
  for (const line of md.split('\n')) {
    if (/^```/.test(line)) {
      inCode = !inCode;
      if (para.length) break;
      continue;
    }
    if (inCode) continue;
    if (!line.trim() || /^(#{1,6}\s|>|\s*[-*]\s|\s*\d+\.\s|!\[)/.test(line)) {
      if (para.length) break;
      continue;
    }
    para.push(line.trim());
  }
  return plainText(para.join(' '));
}

/**
 * 解析 Markdown 稿件。
 * @param {string} text 原文
 * @param {{ baseUrl?: string, imageBaseUrl?: string }} [options] 相对链接、相对图片的基准地址（GitHub 上图片要用 raw 地址）
 * @returns {Post & { source: 'front-matter' | 'readme' }}
 */
export function parsePost(text, options = {}) {
  const src = String(text).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  const meta = fm ? parseFrontMatter(fm[1]) : {};
  let body = stripLeadingComments(fm ? fm[2] : src);
  let title = typeof meta.title === 'string' ? meta.title : '';
  const readme = !title;
  if (readme) {
    // README：第一个一级标题当标题，从正文里去掉。
    const h1 = /^#\s+(.+)$/m.exec(body.replace(/^```[\s\S]*?^```/gm, ''));
    if (h1) {
      title = plainText(h1[1]);
      body = body.replace(h1[0], '');
    }
    body = stripBadges(stripRawHtml(body));
  }
  body = absolutizeLinks(body, options.baseUrl, options.imageBaseUrl ?? options.baseUrl).trim();
  const summary = String(meta.summary ?? meta.description ?? '') || firstParagraph(body).slice(0, 120);
  return {
    title: title.trim(),
    summary,
    tags: splitList(meta.tags ?? meta.tag),
    keywords: splitList(meta.keywords),
    cover: typeof meta.cover === 'string' ? meta.cover : '',
    body,
    source: readme ? 'readme' : 'front-matter',
  };
}

/**
 * 把常见的仓库地址换成 raw 地址：github.com/o/r → README；github.com/o/r/blob/b/p → raw。
 * 返回 { fetchUrl, baseUrl, imageBaseUrl }：链接补成能在网页上打开的 blob 地址，图片补成 raw 地址（blob 地址是网页不是图片）。
 */
export function resolveSource(input) {
  const url = new URL(String(input).trim());
  if (url.hostname === 'github.com') {
    const [owner, repo, kind, branch, ...rest] = url.pathname.split('/').filter(Boolean);
    if (owner && repo && !kind) {
      return {
        fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/README.md`,
        baseUrl: `https://github.com/${owner}/${repo}/blob/HEAD/`,
        imageBaseUrl: `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/`,
      };
    }
    if (kind === 'blob' && branch) {
      const path = rest.join('/');
      const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`;
      return { fetchUrl: raw, baseUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${path}`, imageBaseUrl: raw };
    }
  }
  if (url.hostname === 'raw.githubusercontent.com') {
    const [owner, repo, branch, ...rest] = url.pathname.split('/').filter(Boolean);
    return { fetchUrl: url.href, baseUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${rest.join('/')}`, imageBaseUrl: url.href };
  }
  return { fetchUrl: url.href, baseUrl: url.href, imageBaseUrl: url.href };
}

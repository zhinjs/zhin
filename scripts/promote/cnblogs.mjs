#!/usr/bin/env node
/**
 * 博客园 MetaWeblog 发布通道（推广用）。
 *
 * 用法：
 *   node scripts/promote/cnblogs.mjs check
 *   node scripts/promote/cnblogs.mjs draft   promotion/posts/launch.zh.md
 *   node scripts/promote/cnblogs.mjs publish promotion/posts/launch.zh.md
 *
 * check 只校验凭据（blogger.getUsersBlogs），不写任何内容；
 * draft 在博客园后台存为草稿（publish=false），不公开；
 * publish 才会公开发布。
 *
 * 环境变量：CNBLOGS_BLOG_APP（博客地址名）、CNBLOGS_USER（登录名）、
 * CNBLOGS_TOKEN（后台「设置 → 其他设置 → MetaWeblog 访问令牌」）。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function escapeXml(text) {
  return String(text)
    // XML 1.0 forbids these control characters; the server would reject the call.
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** @param {unknown} value */
export function encodeValue(value) {
  if (typeof value === 'boolean') return `<value><boolean>${value ? 1 : 0}</boolean></value>`;
  if (Array.isArray(value)) {
    return `<value><array><data>${value.map(encodeValue).join('')}</data></array></value>`;
  }
  if (value && typeof value === 'object') {
    const members = Object.entries(value)
      .map(([name, v]) => `<member><name>${escapeXml(name)}</name>${encodeValue(v)}</member>`)
      .join('');
    return `<value><struct>${members}</struct></value>`;
  }
  return `<value><string>${escapeXml(value)}</string></value>`;
}

/** @param {string} method @param {unknown[]} params */
export function buildCall(method, params) {
  const body = params.map((p) => `<param>${encodeValue(p)}</param>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><methodCall><methodName>${escapeXml(method)}</methodName><params>${body}</params></methodCall>`;
}

/** Returns the fault string of an XML-RPC response, or undefined. */
export function parseFault(xml) {
  if (!/<fault>/.test(xml)) return undefined;
  const m = /<name>faultString<\/name>\s*<value>(?:<string>)?([\s\S]*?)(?:<\/string>)?<\/value>/.exec(xml);
  return m ? m[1].trim() : 'unknown XML-RPC fault';
}

/** Splits `---` front matter (title only) from a Markdown post. */
export function parsePost(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error('post needs front matter with a title');
  let title = /^title:\s*(.+)$/m.exec(m[1])?.[1].trim();
  const quoted = title && /^(['"])([\s\S]*)\1$/.exec(title);
  if (quoted) title = quoted[2].trim();
  if (!title) throw new Error('post front matter has no title');
  return { title, body: m[2].trim() };
}

async function call(endpoint, method, params) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'text/xml; charset=utf-8' },
    body: buildCall(method, params),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const fault = parseFault(text);
  if (fault) throw new Error(`${method}: ${fault}`);
  return text;
}

async function main([mode, file]) {
  const blogApp = process.env.CNBLOGS_BLOG_APP;
  const user = process.env.CNBLOGS_USER;
  const token = process.env.CNBLOGS_TOKEN;
  if (!blogApp || !user || !token) {
    throw new Error('CNBLOGS_BLOG_APP, CNBLOGS_USER and CNBLOGS_TOKEN must be set');
  }
  const endpoint = `https://rpc.cnblogs.com/metaweblog/${encodeURIComponent(blogApp)}`;

  if (mode === 'check') {
    await call(endpoint, 'blogger.getUsersBlogs', ['', user, token]);
    process.stdout.write('cnblogs: credentials ok\n');
    return;
  }
  if (mode !== 'draft' && mode !== 'publish') {
    throw new Error('mode must be check, draft or publish');
  }
  if (!file) throw new Error('a post file is required');
  const { title, body } = parsePost(fs.readFileSync(file, 'utf8'));
  if (mode === 'publish' && /<!--\s*草稿/.test(body)) {
    throw new Error(`${file} still has the draft comment; remove it before publishing`);
  }
  const blogs = await call(endpoint, 'blogger.getUsersBlogs', ['', user, token]);
  const blogId = /<name>blogid<\/name>\s*<value>(?:<string>)?([^<]+)/.exec(blogs)?.[1].trim();
  if (!blogId) throw new Error('blogger.getUsersBlogs returned no blogid');
  const xml = await call(endpoint, 'metaWeblog.newPost', [
    blogId,
    user,
    token,
    { title, description: body, categories: ['[Markdown]'] },
    mode === 'publish',
  ]);
  const id = /<string>(\d+)<\/string>/.exec(xml)?.[1] ?? '?';
  process.stdout.write(`cnblogs: ${mode === 'publish' ? 'published' : 'saved draft'} post ${id}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}

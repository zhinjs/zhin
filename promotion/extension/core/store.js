/**
 * 弹出菜单和发布编辑器共用的状态：稿件、各平台单独改的字段、勾选、登录状态、填写进度。
 * 都存在 chrome.storage.local，两个界面同时开着时通过 onChanged 互相同步。
 */
import { emptyPost, parsePost, resolveSource } from './post.js';

export const DEFAULT_SOURCE = 'https://raw.githubusercontent.com/zhinjs/zhin/main/promotion/posts/launch.zh.md';
const KEYS = ['post', 'overrides', 'selected', 'logins', 'fills', 'source', 'sourceLabel'];

export async function loadState() {
  const s = await chrome.storage.local.get(KEYS);
  return {
    post: { ...emptyPost(), ...(s.post ?? {}) },
    overrides: s.overrides ?? {},
    selected: new Set(s.selected ?? []),
    logins: s.logins ?? {},
    fills: s.fills ?? {},
    source: s.source ?? '',
    sourceLabel: s.sourceLabel ?? '',
  };
}

export function savePost(post) {
  return chrome.storage.local.set({ post });
}
export function saveOverrides(overrides) {
  return chrome.storage.local.set({ overrides });
}
export function saveSelected(selected) {
  return chrome.storage.local.set({ selected: [...selected] });
}

/** 监听另一个界面改动的状态。 */
export function onStateChange(fn) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const patch = {};
    for (const key of KEYS) if (key in changes) patch[key] = changes[key].newValue;
    if (Object.keys(patch).length) fn(patch);
  });
}

export function hasPost(post) {
  return !!(post?.title?.trim() || post?.body?.trim());
}

/** 导入后替换稿件，清掉各平台单独改过的字段（它们是针对旧稿件的）。 */
async function replacePost(parsed, label, source = '') {
  const { source: kind, ...post } = parsed;
  await chrome.storage.local.set({ post, overrides: {}, source, sourceLabel: `${label} · ${kind === 'readme' ? '按 README 解析' : '读取了 front matter'}` });
  return post;
}

export async function importFromUrl(input) {
  const { fetchUrl, baseUrl, imageBaseUrl } = resolveSource(input);
  const res = await fetch(fetchUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(res.status === 404 ? '找不到这个文件（HTTP 404）。分支还没合并，或者路径写错了' : `HTTP ${res.status}`);
  }
  return replacePost(parsePost(await res.text(), { baseUrl, imageBaseUrl }), new URL(fetchUrl).host, input);
}

export async function importFromText(text, label) {
  if (!text.trim()) throw new Error('内容是空的');
  return replacePost(parsePost(text), label);
}

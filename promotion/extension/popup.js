import { PLATFORMS, parsePost } from './platforms.js';

const DEFAULT_SOURCE = 'https://raw.githubusercontent.com/zhinjs/zhin/main/promotion/posts/launch.zh.md';
const $ = (id) => document.getElementById(id);
const STATE_TEXT = {
  'logged-in': '已登录',
  'logged-out': '未登录',
  error: '检查失败',
  manual: '需确认',
  pending: '检查中',
};
// 各平台的识别色和首字，用来画列表里的小图标。
const BRAND = {
  juejin: ['#1e80ff', '掘'],
  zhihu: ['#1772f6', '知'],
  csdn: ['#fc5531', 'C'],
  segmentfault: ['#009a61', '思'],
  cnblogs: ['#2a6fb6', '博'],
  oschina: ['#2dbe60', 'O'],
  blog: ['#5b5fe0', '凉'],
  bilibili: ['#fb7299', 'B'],
  weixin: ['#07c160', '公'],
};

let post;
let states = new Map();
let fillResults = {};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

function lastFillText(id) {
  const last = fillResults[id];
  if (!last) return undefined;
  const when = new Date(last.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (last.error) return `${when} 填入失败：${last.error}`;
  const mark = (ok) => (ok ? '✓' : '✗');
  const parts = [`标题${mark(last.titleFilled)}`];
  if (last.bodyFilled !== undefined) parts.push(`正文${mark(last.bodyFilled)}`);
  if (last.publishFound !== undefined) parts.push(`发布按钮${mark(last.publishFound)}`);
  return `${when} ${parts.join(' ')}`;
}

function render() {
  $('platforms').replaceChildren(
    ...PLATFORMS.map((p) => {
      const [color, letter] = BRAND[p.id] ?? ['#6b7180', p.name[0]];
      const state = states.get(p.id)?.state ?? 'pending';

      const avatar = el('span', 'avatar', letter);
      avatar.style.background = color;

      const name = el('div', 'name', p.name);
      if (!p.verified) name.append(el('span', 'tag', '待实测'));
      const meta = el('div', 'meta');
      meta.append(name, el('div', 'sub', lastFillText(p.id) ?? hostOf(p.editor)));

      const pill = el('span', `pill ${state}`, STATE_TEXT[state]);
      const detail = states.get(p.id)?.detail;
      if (detail) pill.title = detail;

      const btn = el('button', state === 'logged-in' ? 'fill' : 'fill ghost', '填入');
      btn.type = 'button';
      btn.disabled = !post;
      btn.title = post ? `打开${p.name}编辑器，填入标题和正文（不点发布）` : '先载入推广稿';
      btn.onclick = () => fill(p, btn);

      const row = el('li', 'row');
      row.append(avatar, meta, pill, btn);
      return row;
    }),
  );
  const count = (pred) => [...states.values()].filter(pred).length;
  const checked = states.size > 0;
  $('n-ok').textContent = checked ? count((s) => s.state === 'logged-in') : '–';
  $('n-manual').textContent = checked ? count((s) => s.state === 'manual') : '–';
  $('n-bad').textContent = checked ? count((s) => s.state === 'logged-out' || s.state === 'error') : '–';
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

async function load() {
  const source = $('source').value.trim() || DEFAULT_SOURCE;
  await chrome.storage.local.set({ source });
  const title = $('post-title');
  title.className = 'post-title muted';
  title.textContent = '载入中…';
  $('post-meta').textContent = '';
  try {
    const res = await fetch(source, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    post = parsePost(await res.text());
    title.className = 'post-title';
    title.textContent = post.title;
    $('post-meta').textContent = `正文 ${post.body.length.toLocaleString('zh-CN')} 字 · ${hostOf(source)}`;
  } catch (error) {
    post = undefined;
    title.className = 'post-title error';
    title.textContent = `载入失败：${error.message}`;
    $('post-meta').textContent = '展开「稿件来源」检查地址';
  }
  render();
}

async function check() {
  const btn = $('check');
  btn.classList.add('spinning');
  btn.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'check-all' });
    states = new Map(result.map((s) => [s.id, s]));
    setStatus('');
  } catch (error) {
    setStatus(`登录检查失败：${error.message}`, true);
  } finally {
    btn.classList.remove('spinning');
    btn.disabled = false;
    render();
  }
}

let filling = false;
async function fill(platform, btn) {
  if (filling || !post) return;
  filling = true;
  btn.disabled = true;
  btn.textContent = '打开中';
  try {
    await navigator.clipboard.writeText(post.body);
    // 编辑器标签页一激活弹窗就会关闭；结果由后台存下并用角标提示，下次打开弹窗时显示在该行下方。
    const result = await chrome.runtime.sendMessage({ type: 'open-editor', id: platform.id, title: post.title, body: post.body });
    if (result) fillResults[platform.id] = result;
    if (result?.error) setStatus(`${platform.name}：${result.error}`, true);
    else
      setStatus(
        `${platform.name}：${lastFillText(platform.id) ?? (result?.titleFilled ? '标题已填' : '没找到标题框')}，检查后再发布`,
      );
  } catch (error) {
    setStatus(`${platform.name}：${error.message}`, true);
  } finally {
    filling = false;
    render();
  }
}

$('load').onclick = load;
$('check').onclick = check;
$('source').addEventListener('change', load);
chrome.action.setBadgeText({ text: '' });
chrome.storage.local.get(['source', 'results']).then(({ source, results }) => {
  $('source').value = source || DEFAULT_SOURCE;
  fillResults = results ?? {};
  render();
  load();
  check();
});

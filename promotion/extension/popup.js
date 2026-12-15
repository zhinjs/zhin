import { PLATFORMS, parsePost } from './platforms.js';

const DEFAULT_SOURCE = 'https://raw.githubusercontent.com/zhinjs/zhin/main/promotion/posts/launch.zh.md';
const $ = (id) => document.getElementById(id);
const STATE_TEXT = { 'logged-in': '已登录', 'logged-out': '未登录', error: '检查失败', manual: '打开确认' };
let post;

function render(states = []) {
  const byId = new Map(states.map((s) => [s.id, s]));
  $('platforms').replaceChildren(
    ...PLATFORMS.map((p) => {
      const tr = document.createElement('tr');
      const state = byId.get(p.id)?.state;
      const name = document.createElement('td');
      name.textContent = p.verified ? p.name : `${p.name}（待实测）`;
      const st = document.createElement('td');
      st.textContent = state ? STATE_TEXT[state] : '—';
      if (state) st.className = state;
      const act = document.createElement('td');
      const btn = document.createElement('button');
      btn.textContent = '填入';
      btn.disabled = !post;
      btn.onclick = () => fill(p);
      act.append(btn);
      tr.append(name, st, act);
      return tr;
    }),
  );
}

async function load() {
  const source = $('source').value.trim() || DEFAULT_SOURCE;
  await chrome.storage.local.set({ source });
  $('status').textContent = '载入中…';
  try {
    const res = await fetch(source, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    post = parsePost(await res.text());
    $('status').textContent = `已载入：${post.title}`;
  } catch (error) {
    post = undefined;
    $('status').textContent = `载入失败：${error.message}`;
  }
  render(lastStates);
}

let lastStates = [];
async function check() {
  $('status').textContent = '检查中…';
  lastStates = await chrome.runtime.sendMessage({ type: 'check-all' });
  const ok = lastStates.filter((s) => s.state === 'logged-in').length;
  const manual = lastStates.filter((s) => s.state === 'manual').length;
  $('status').textContent = `${ok} 个已登录，${manual} 个需打开编辑器确认`;
  render(lastStates);
}

async function fill(platform) {
  await navigator.clipboard.writeText(post.body);
  const result = await chrome.runtime.sendMessage({ type: 'open-editor', id: platform.id, title: post.title });
  $('status').textContent = result?.titleFilled
    ? `${platform.name}：标题已填，正文已复制，粘贴进编辑器后检查再发布`
    : `${platform.name}：没找到标题框，标题和正文需手动粘贴（正文已复制）`;
}

$('load').onclick = load;
$('check').onclick = check;
chrome.storage.local.get('source').then(({ source }) => {
  $('source').value = source || DEFAULT_SOURCE;
  render();
});

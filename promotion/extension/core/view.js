/** 弹出菜单和发布编辑器共用的显示逻辑。 */
import { adaptPost, blockingIssues } from './adapter.js';

export const STATE_TEXT = {
  'logged-in': '已登录',
  'logged-out': '未登录',
  setup: '待开通',
  'need-tab': '需打开后台',
  error: '检查失败',
  unknown: '未知',
  pending: '检查中',
};
export const PHASE_TEXT = { queued: '排队中', opening: '打开编辑器', filling: '填写中' };
const FIELD_TEXT = { title: '标题', summary: '摘要', author: '作者', body: '正文' };

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

export function avatar(adapter, size = '') {
  const [color, letter] = adapter.brand;
  const node = el('span', `avatar ${size}`.trim(), letter);
  node.style.background = color;
  return node;
}

/** 平台现在能不能填写；不能时返回原因（给勾选框和按钮的提示）。 */
export function fillBlocker(adapter, state) {
  if (!adapter.fill) return '这个平台还不支持自动填写';
  const login = state.logins[adapter.id]?.state;
  if (login !== 'logged-in') return `${STATE_TEXT[login ?? 'pending']}，不能填写`;
  const blocking = blockingIssues(adaptPost(adapter, state.post, state.overrides[adapter.id]));
  if (blocking.length) return blocking[0].text;
  return null;
}

/** 列表里一行的副标题：正在填写的进度、上次填写结果，或者最要紧的一条合规提示。 */
export function rowSubtitle(adapter, state) {
  const f = state.fills[adapter.id];
  if (f && PHASE_TEXT[f.phase]) return { cls: 'busy', text: `${PHASE_TEXT[f.phase]}…`, spin: true };
  if (f?.phase === 'failed') return { cls: 'bad', text: `填写失败：${f.error}` };
  if (f?.result) {
    const parts = Object.entries(f.result)
      .filter(([k]) => FIELD_TEXT[k])
      .map(([k, v]) => `${FIELD_TEXT[k]}${v === 'ok' ? '✓' : '✗'}`);
    parts.push(f.result.publish ? '发布键在位' : '没找到发布键');
    const when = new Date(f.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return { cls: f.phase === 'done' ? 'ok' : 'warn', text: `${when} 已填：${parts.join(' ')}` };
  }
  const issues = adaptPost(adapter, state.post, state.overrides[adapter.id]).issues;
  const first = issues.find((i) => i.level === 'error') ?? issues.find((i) => i.level === 'warn');
  if (!first) return { cls: '', text: hostOf(adapter.home) };
  return { cls: first.level === 'error' ? 'bad' : '', text: first.text, title: issues.map((i) => i.text).join('\n') };
}

/** 一行右侧的操作：未登录去登录，没开通去开通，登录了就「发布」（进发布编辑器）。 */
export function rowAction(adapter, state) {
  const login = state.logins[adapter.id]?.state;
  if (login === 'logged-out') return { label: '去登录', kind: 'login' };
  if (login === 'setup') return { label: '去开通', kind: 'setup' };
  if (login === 'need-tab') return { label: '打开后台', kind: 'login' };
  if (login === 'logged-in' && adapter.fill) return { label: '发布', kind: 'editor', primary: true };
  return null;
}

let toastTimer;
export function toast(text, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 2600);
}

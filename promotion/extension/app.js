import { ADAPTERS, getAdapter } from './adapters/index.js';
import { RULE_TEXT, adaptPost, blockingIssues } from './core/adapter.js';
import { markdownToHtml } from './core/markdown.js';
import { emptyPost, parsePost, resolveSource, splitList } from './core/post.js';

const DEFAULT_SOURCE = 'https://raw.githubusercontent.com/zhinjs/zhin/main/promotion/posts/launch.zh.md';
const $ = (id) => document.getElementById(id);

const STATE_TEXT = {
  'logged-in': '已登录',
  'logged-out': '未登录',
  setup: '待开通',
  'need-tab': '需打开后台',
  error: '检查失败',
  unknown: '未知',
  pending: '检查中',
};
const PHASE_TEXT = { queued: '排队中', opening: '打开编辑器', filling: '填写中' };

let post = emptyPost();
let overrides = {};
let selected = new Set();
let logins = {};
let fills = {};
let current = null; // 当前打开的平台适配页
let checking = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const len = (s) => [...String(s ?? '')].length;
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

let toastTimer;
function toast(text, isError = false) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 2600);
}

const saveDebounced = (() => {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => chrome.storage.local.set({ post, overrides, selected: [...selected] }), 300);
  };
})();

function adapted(adapter) {
  return adaptPost(adapter, post, overrides[adapter.id]);
}

/** 平台能不能勾选填写；不能时返回原因。 */
function fillBlocker(adapter) {
  if (!adapter.fill) return '这个平台还不支持自动填写';
  const state = logins[adapter.id]?.state;
  if (state !== 'logged-in') return `${STATE_TEXT[state ?? 'pending']}，不能填写`;
  const blocking = blockingIssues(adapted(adapter));
  if (blocking.length) return blocking[0].text;
  return null;
}

// ───────── 平台列表 ─────────

function fillSummary(f) {
  if (!f) return null;
  if (PHASE_TEXT[f.phase]) return { cls: 'busy', text: `${PHASE_TEXT[f.phase]}…`, spin: true };
  if (f.phase === 'failed') return { cls: 'bad', text: `填写失败：${f.error}` };
  const r = f.result ?? {};
  const mark = (v) => (v === 'ok' ? '✓' : v === 'skipped' ? null : '✗');
  const parts = [];
  for (const [key, label] of [
    ['title', '标题'],
    ['summary', '摘要'],
    ['body', '正文'],
  ]) {
    const m = mark(r[key]);
    if (m) parts.push(`${label}${m}`);
  }
  parts.push(r.publish ? '发布键在位' : '没找到发布键');
  const when = new Date(f.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return { cls: f.phase === 'done' ? 'ok' : 'warn', text: `${when} ${parts.join(' ')}` };
}

function rowAction(adapter) {
  const state = logins[adapter.id]?.state;
  const f = fills[adapter.id];
  if (state === 'logged-out') return ['去登录', 'login'];
  if (state === 'setup') return ['去开通', 'setup'];
  if (state === 'need-tab') return ['打开后台', 'login'];
  if (f?.tabId !== undefined && !PHASE_TEXT[f.phase]) return ['查看', 'editor'];
  return null;
}

function renderList() {
  const rows = ADAPTERS.map((adapter) => {
    const [color, letter] = adapter.brand;
    const login = logins[adapter.id];
    const state = checking && !login ? 'pending' : (login?.state ?? 'pending');
    const blocker = fillBlocker(adapter);
    // 登录状态出来之后才清掉不能填的勾选，检查期间保留。
    if (blocker && !checking && logins[adapter.id]) selected.delete(adapter.id);

    const box = el('input');
    box.type = 'checkbox';
    box.checked = selected.has(adapter.id);
    box.disabled = !!blocker;
    box.title = blocker ?? `填入${adapter.name}`;
    box.setAttribute('aria-label', `选中${adapter.name}`);
    box.onclick = (e) => e.stopPropagation();
    box.onchange = () => {
      if (box.checked) selected.add(adapter.id);
      else selected.delete(adapter.id);
      saveDebounced();
      renderFooter();
    };

    const avatar = el('span', 'avatar', letter);
    avatar.style.background = color;

    const meta = el('div', 'meta');
    meta.append(el('div', 'name', adapter.name));
    const fs = fillSummary(fills[adapter.id]);
    const sub = el('div', `sub ${fs?.cls ?? ''}`);
    if (fs?.spin) sub.append(el('span', 'spinner'), ' ');
    if (fs) sub.append(fs.text);
    else {
      const issues = adapted(adapter).issues;
      const errors = issues.filter((i) => i.level === 'error').length;
      const warns = issues.filter((i) => i.level === 'warn').length;
      if (errors) {
        sub.classList.add('bad');
        sub.append(issues.find((i) => i.level === 'error').text);
      } else {
        const firstWarn = issues.find((i) => i.level === 'warn');
        sub.append(firstWarn ? `${firstWarn.text}${warns > 1 ? `（共 ${warns} 条提示）` : ''}` : hostOf(adapter.home));
        sub.title = issues.map((i) => i.text).join('\n');
      }
    }
    meta.append(sub);

    const end = el('div', 'end');
    const pill = el('span', `pill ${state}`, STATE_TEXT[state]);
    if (login?.detail) pill.title = login.detail;
    end.append(pill);
    const action = rowAction(adapter);
    if (action) {
      const btn = el('button', 'row-action', action[0]);
      btn.type = 'button';
      btn.onclick = (e) => {
        e.stopPropagation();
        chrome.runtime.sendMessage({ type: 'open', id: adapter.id, kind: action[1] });
      };
      end.append(btn);
    }

    const row = el('li', `row${current === adapter.id ? ' current' : ''}`);
    row.tabIndex = 0;
    row.setAttribute('aria-label', `${adapter.name}，${STATE_TEXT[state]}`);
    row.onclick = () => openPlatform(adapter.id);
    row.onkeydown = (e) => {
      if (e.key === 'Enter') openPlatform(adapter.id);
    };
    row.append(box, avatar, meta, end);
    return row;
  });
  $('platforms').replaceChildren(...rows);

  const states = Object.values(logins).map((l) => l.state);
  const has = Object.keys(logins).length > 0;
  $('n-ok').textContent = has ? states.filter((s) => s === 'logged-in').length : '–';
  $('n-todo').textContent = has ? states.filter((s) => s === 'setup' || s === 'need-tab' || s === 'error' || s === 'unknown').length : '–';
  $('n-bad').textContent = has ? states.filter((s) => s === 'logged-out').length : '–';
  renderFooter();
}

function renderFooter() {
  const busy = Object.values(fills).some((f) => PHASE_TEXT[f.phase]);
  const n = selected.size;
  const btn = $('fill');
  btn.disabled = n === 0 || busy;
  btn.textContent = busy ? '正在填写…' : n ? `填入选中的 ${n} 个平台` : '填入选中的平台';
  const ready = ADAPTERS.filter((a) => !fillBlocker(a)).length;
  $('fill-hint').textContent = busy
    ? '编辑器在后台标签页里依次打开填写，可以继续改稿；进度显示在列表里。'
    : `${ready} 个平台可以填写。编辑器在后台标签页打开，填完点「查看」检查；扩展不会点发布。`;
}

// ───────── 稿件 ─────────

function renderPost() {
  $('f-title').value = post.title;
  $('f-summary').value = post.summary;
  $('f-tags').value = post.tags.join(', ');
  $('f-keywords').value = post.keywords.join(', ');
  $('f-cover').value = post.cover;
  $('f-body').value = post.body;
  renderCounts();
}

function renderCounts() {
  $('title-count').textContent = `${len(post.title)} 字`;
  $('summary-count').textContent = `${len(post.summary)} 字`;
  $('body-count').textContent = `${len(post.body).toLocaleString('zh-CN')} 字`;
  if (!$('body-rendered').hidden) $('body-rendered').innerHTML = markdownToHtml(post.body);
}

function onPostEdited() {
  post = {
    title: $('f-title').value,
    summary: $('f-summary').value,
    tags: splitList($('f-tags').value),
    keywords: splitList($('f-keywords').value),
    cover: $('f-cover').value.trim(),
    body: $('f-body').value,
  };
  renderCounts();
  saveDebounced();
  renderList();
}

function applyLoaded(text, label, baseUrl) {
  const parsed = parsePost(text, { baseUrl });
  const { source, ...rest } = parsed;
  post = rest;
  renderPost();
  saveDebounced();
  renderList();
  if (current) renderPlatform();
  $('source-state').textContent = `${label} · ${source === 'readme' ? '按 README 解析' : '读取了 front matter'}`;
  toast(`已载入：${post.title || '（没有标题）'}`);
}

async function loadFromUrl() {
  const input = $('source').value.trim() || DEFAULT_SOURCE;
  $('source').value = input;
  await chrome.storage.local.set({ source: input });
  const btn = $('load');
  btn.disabled = true;
  btn.textContent = '载入中';
  try {
    const { fetchUrl, baseUrl } = resolveSource(input);
    const res = await fetch(fetchUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status === 404 ? 'HTTP 404（分支没合并或路径不对？）' : `HTTP ${res.status}`);
    applyLoaded(await res.text(), hostOf(fetchUrl), baseUrl);
  } catch (error) {
    $('source-state').textContent = '';
    toast(`载入失败：${error.message}`, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '载入';
  }
}

// ───────── 平台适配页 ─────────

function openPlatform(id) {
  current = id;
  const adapter = getAdapter(id);
  $('tab-platform').hidden = false;
  $('tab-platform').textContent = adapter.name;
  showTab('platform');
  renderPlatform(true);
  renderList();
}

function showTab(which) {
  const isPost = which === 'post';
  $('panel-post').hidden = !isPost;
  $('panel-platform').hidden = isPost;
  $('tab-post').classList.toggle('active', isPost);
  $('tab-platform').classList.toggle('active', !isPost);
  $('tab-post').setAttribute('aria-selected', String(isPost));
  $('tab-platform').setAttribute('aria-selected', String(!isPost));
}

function countText(n, range, unit = '字') {
  if (!range) return `${n} ${unit}`;
  const [min, max] = range;
  if (max) return `${n} / ${max} ${unit}${min > 1 ? `，至少 ${min}` : ''}`;
  return `${n} ${unit}，至少 ${min}`;
}
function setCount(node, n, range, unit) {
  node.textContent = countText(n, range, unit);
  node.classList.toggle('over', !!range && ((range[1] && n > range[1]) || n < range[0]));
}

let previewMode = 'rendered';
function renderPlatform(resetInputs = false) {
  const adapter = getAdapter(current);
  if (!adapter) return;
  const own = overrides[adapter.id] ?? {};
  const a = adapted(adapter);
  const [color, letter] = adapter.brand;
  $('p-avatar').textContent = letter;
  $('p-avatar').style.background = color;
  $('p-name').textContent = adapter.name;
  const login = logins[adapter.id];
  const format = adapter.fill?.body?.method === 'codemirror' || adapter.fill?.body?.method === 'insert-text' || adapter.fill?.body?.method === 'value' ? 'Markdown' : '富文本（HTML）';
  $('p-meta').textContent = `${STATE_TEXT[login?.state ?? 'pending']} · 正文按 ${adapter.fill ? format : '—'} 填入 · ${hostOf(adapter.home)}`;
  const blocker = fillBlocker(adapter);
  $('p-fill').disabled = !!blocker || Object.values(fills).some((f) => PHASE_TEXT[f.phase]);
  $('p-fill').title = blocker ?? '在后台标签页打开编辑器并填入';
  $('p-open').textContent = fills[adapter.id]?.tabId !== undefined ? '切到编辑器' : '打开编辑器';

  $('p-rules').textContent = (adapter.rules ?? []).length ? `已套用：${adapter.rules.map((r) => RULE_TEXT[r]).join('；')}` : '';
  const items = a.issues.length ? a.issues : [{ level: 'ok', text: '没有问题' }];
  $('p-issues').replaceChildren(...items.map((i) => el('li', `issue ${i.level}`, i.text)));

  if (resetInputs) {
    $('p-title').value = own.title ?? '';
    $('p-summary').value = own.summary ?? '';
    $('p-tags').value = (own.tags ?? []).join(', ');
    $('p-body-own').checked = typeof own.body === 'string';
    $('p-body').value = typeof own.body === 'string' ? own.body : a.markdown;
  }
  $('p-title').placeholder = post.title || '标题';
  $('p-summary').placeholder = post.summary || '摘要';
  $('p-tags').placeholder = post.tags.join(', ') || '标签';
  $('p-body').hidden = !$('p-body-own').checked;
  $('p-summary-field').hidden = !adapter.fields?.summary;
  setCount($('p-title-count'), len(a.title), adapter.limits?.title);
  setCount($('p-summary-count'), len(a.summary), adapter.limits?.summary);
  setCount($('p-tags-count'), a.tags.length, adapter.limits?.tags, '个');

  $('p-preview').hidden = previewMode !== 'rendered';
  $('p-source').hidden = previewMode !== 'source';
  const isHtml = format !== 'Markdown';
  const header = `<h1>${a.title.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])}</h1>`;
  $('p-preview').innerHTML = header + a.html;
  $('p-source').textContent = isHtml ? a.html : a.markdown;
}

function onPlatformEdited() {
  const adapter = getAdapter(current);
  const own = {
    title: $('p-title').value,
    summary: $('p-summary').value,
    tags: splitList($('p-tags').value),
  };
  if ($('p-body-own').checked) own.body = $('p-body').value;
  overrides[adapter.id] = own;
  saveDebounced();
  renderPlatform();
  renderList();
}

async function copy(kind) {
  const adapter = getAdapter(current);
  const a = adapted(adapter);
  const text = { title: a.title, summary: a.summary, tags: a.tags.join(' '), body: a.markdown }[kind];
  if (kind === 'body' && adapter.fill?.body && !['codemirror', 'insert-text', 'value'].includes(adapter.fill.body.method)) {
    // 富文本平台复制成 HTML，粘贴后保留排版。
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([a.html], { type: 'text/html' }),
        'text/plain': new Blob([a.markdown], { type: 'text/plain' }),
      }),
    ]);
  } else await navigator.clipboard.writeText(text);
  toast('已复制');
}

// ───────── 登录检查与填写 ─────────

async function check() {
  if (checking) return;
  checking = true;
  logins = {};
  $('check').classList.add('busy');
  $('check').disabled = true;
  renderList();
  try {
    logins = await chrome.runtime.sendMessage({ type: 'check-all' });
  } catch (error) {
    toast(`登录检查失败：${error.message}`, true);
  } finally {
    checking = false;
    $('check').classList.remove('busy');
    $('check').disabled = false;
    renderList();
    if (current) renderPlatform();
  }
}

async function fill(ids) {
  const jobs = ids
    .map(getAdapter)
    .filter((a) => a && !fillBlocker(a))
    .map((a) => {
      const x = adapted(a);
      return { id: a.id, content: { title: x.title, summary: x.summary, markdown: x.markdown, html: x.html, probe: x.probe } };
    });
  if (!jobs.length) return;
  for (const job of jobs) fills[job.id] = { phase: 'queued', at: Date.now() };
  renderList();
  if (current) renderPlatform();
  await chrome.runtime.sendMessage({ type: 'fill', jobs });
  toast(`开始填写 ${jobs.length} 个平台`);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'fill-progress') return;
  fills[message.id] = message.fill;
  renderList();
  if (current) renderPlatform();
  const adapter = getAdapter(message.id);
  if (message.fill.phase === 'done') toast(`${adapter.name} 已填好，点「查看」检查`);
  if (message.fill.phase === 'partial') toast(`${adapter.name} 没有全部填上，点「查看」看看`, true);
  if (message.fill.phase === 'failed') toast(`${adapter.name}：${message.fill.error}`, true);
});

// ───────── 事件 ─────────

for (const id of ['f-title', 'f-summary', 'f-tags', 'f-keywords', 'f-cover', 'f-body']) $(id).addEventListener('input', onPostEdited);
for (const id of ['p-title', 'p-summary', 'p-tags', 'p-body']) $(id).addEventListener('input', onPlatformEdited);
$('p-body-own').addEventListener('change', () => {
  if ($('p-body-own').checked) $('p-body').value = adapted(getAdapter(current)).markdown;
  onPlatformEdited();
});
$('p-reset').onclick = () => {
  delete overrides[current];
  saveDebounced();
  renderPlatform(true);
  renderList();
};
$('p-fill').onclick = () => fill([current]);
$('p-open').onclick = () => chrome.runtime.sendMessage({ type: 'open', id: current, kind: 'editor' });
$('p-view-rendered').onclick = () => {
  previewMode = 'rendered';
  $('p-view-rendered').classList.add('active');
  $('p-view-source').classList.remove('active');
  renderPlatform();
};
$('p-view-source').onclick = () => {
  previewMode = 'source';
  $('p-view-source').classList.add('active');
  $('p-view-rendered').classList.remove('active');
  renderPlatform();
};
for (const btn of document.querySelectorAll('[data-copy]')) btn.onclick = () => copy(btn.dataset.copy).catch((e) => toast(`复制失败：${e.message}`, true));
$('body-edit').onclick = () => {
  $('body-edit').classList.add('active');
  $('body-preview').classList.remove('active');
  $('f-body').hidden = false;
  $('body-rendered').hidden = true;
};
$('body-preview').onclick = () => {
  $('body-preview').classList.add('active');
  $('body-edit').classList.remove('active');
  $('f-body').hidden = true;
  $('body-rendered').hidden = false;
  $('body-rendered').innerHTML = markdownToHtml(post.body);
};
$('tab-post').onclick = () => {
  showTab('post');
};
$('tab-platform').onclick = () => showTab('platform');
$('check').onclick = check;
$('load').onclick = loadFromUrl;
$('source').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') loadFromUrl();
});
$('file').addEventListener('change', async () => {
  const file = $('file').files?.[0];
  if (!file) return;
  try {
    applyLoaded(await file.text(), `本地文件 ${file.name}`);
  } catch (error) {
    toast(`读取失败：${error.message}`, true);
  }
  $('file').value = '';
});
$('select-ready').onclick = () => {
  for (const a of ADAPTERS) if (!fillBlocker(a)) selected.add(a.id);
  saveDebounced();
  renderList();
};
$('fill').onclick = () => fill([...selected]);

// ───────── 启动 ─────────

const saved = await chrome.storage.local.get(['source', 'post', 'overrides', 'selected', 'logins', 'fills']);
$('source').value = saved.source || DEFAULT_SOURCE;
overrides = saved.overrides ?? {};
selected = new Set(saved.selected ?? []);
fills = saved.fills ?? {};
// 上次没跑完的填写（浏览器关了、扩展重载了）不再显示为进行中。
for (const [id, f] of Object.entries(fills)) if (PHASE_TEXT[f.phase]) fills[id] = { ...f, phase: 'failed', error: '上次没有填完' };
if (saved.post?.body || saved.post?.title) {
  post = { ...emptyPost(), ...saved.post };
  renderPost();
  $('source-state').textContent = '已恢复上次编辑的稿件';
} else await loadFromUrl();
renderList();
check();

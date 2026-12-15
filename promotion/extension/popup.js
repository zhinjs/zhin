/**
 * 弹出菜单：导入稿件、勾选平台、批量填入；点某个平台的「发布」进入发布编辑器（各平台共用的表单页）。
 * 批量填入时编辑器在后台标签页打开，菜单不会关，进度逐行显示。
 */
import { ADAPTERS } from './adapters/index.js';
import { adaptPost, fillContent } from './core/adapter.js';
import { hasPost, importFromText, importFromUrl, loadState, onStateChange, saveSelected } from './core/store.js';
import { PHASE_TEXT, STATE_TEXT, avatar, el, fillBlocker, rowAction, rowSubtitle, toast } from './core/view.js';

const $ = (id) => document.getElementById(id);
let state = await loadState();
let checking = false;

function open(kind, id) {
  chrome.runtime.sendMessage({ type: 'open', kind, id });
  window.close();
}

function renderPost() {
  const has = hasPost(state.post);
  $('post-title').textContent = has ? state.post.title || '（没有标题）' : '还没有稿件，先导入一篇';
  $('post-title').className = `post-title${has ? '' : ' empty'}`;
  const words = [...(state.post.body ?? '')].length;
  $('post-meta').textContent = has ? `正文 ${words.toLocaleString('zh-CN')} 字${state.sourceLabel ? ` · ${state.sourceLabel}` : ''}` : '';
  if (!has) $('import').hidden = false;
  $('import-toggle').textContent = $('import').hidden ? (has ? '重新导入' : '导入') : '收起';
}

function renderList() {
  const busy = Object.values(state.fills).some((f) => PHASE_TEXT[f.phase]);
  const fillable = ADAPTERS.filter((a) => !fillBlocker(a, state));
  // 登录状态出来之后才清掉不能填的勾选，检查期间保留。
  if (!checking) for (const id of [...state.selected]) if (!fillable.some((a) => a.id === id)) state.selected.delete(id);

  $('platforms').replaceChildren(
    ...ADAPTERS.map((a) => {
      const login = checking ? 'pending' : (state.logins[a.id]?.state ?? 'pending');
      const blocker = fillBlocker(a, state);
      const box = el('input');
      box.type = 'checkbox';
      box.checked = state.selected.has(a.id);
      box.disabled = !!blocker || checking;
      box.title = blocker ?? `批量填入时包含${a.name}`;
      box.setAttribute('aria-label', `选中${a.name}`);
      box.onchange = () => {
        if (box.checked) state.selected.add(a.id);
        else state.selected.delete(a.id);
        saveSelected(state.selected);
        renderFooter();
      };

      const meta = el('div', 'meta');
      const name = el('div', 'name', a.name);
      const pill = el('span', `pill ${login}`, STATE_TEXT[login]);
      if (state.logins[a.id]?.detail) pill.title = state.logins[a.id].detail;
      name.append(pill);
      const s = rowSubtitle(a, state);
      const sub = el('div', `sub ${s.cls}`);
      if (s.spin) sub.append(el('span', 'spinner'), ' ');
      sub.append(s.text);
      if (s.title) sub.title = s.title;
      meta.append(name, sub);

      const act = el('div', 'act');
      const fill = state.fills[a.id];
      if (fill?.tabId !== undefined && !PHASE_TEXT[fill.phase]) {
        const view = el('button', 'btn sm', '查看');
        view.type = 'button';
        view.title = `切到${a.name}编辑器`;
        view.onclick = () => open('editor', a.id);
        act.append(view);
      }
      const action = rowAction(a, state);
      if (action) {
        const btn = el('button', `btn sm${action.primary ? ' primary' : ''}`, action.label);
        btn.type = 'button';
        if (action.kind === 'editor') {
          btn.title = `在发布编辑器里按${a.name}的要求检查、修改，再填入`;
          btn.onclick = () => open('page', a.id);
        } else btn.onclick = () => open(action.kind, a.id);
        act.append(btn);
      }

      const row = el('li', 'row');
      row.append(box, avatar(a), meta, act);
      return row;
    }),
  );

  const ok = Object.values(state.logins).filter((l) => l.state === 'logged-in').length;
  $('counts').textContent = checking ? '正在检查登录…' : `${ok}/${ADAPTERS.length} 已登录 · ${fillable.length} 个可填`;
  const all = $('all');
  all.disabled = checking || !fillable.length || busy;
  all.checked = fillable.length > 0 && fillable.every((a) => state.selected.has(a.id));
  all.indeterminate = !all.checked && fillable.some((a) => state.selected.has(a.id));
  renderFooter();
}

function renderFooter() {
  const busy = Object.values(state.fills).some((f) => PHASE_TEXT[f.phase]);
  const n = state.selected.size;
  $('fill').disabled = !n || busy || checking;
  $('fill').textContent = busy ? '正在填写…' : n ? `批量填入 ${n} 个平台` : '批量填入';
  $('foot-hint').textContent = busy
    ? '编辑器在后台标签页依次打开填写，菜单可以关掉，进度会保留。'
    : '勾选后批量填入；单个平台点「发布」先在编辑器里检查。扩展不会点发布按钮。';
}

async function check() {
  if (checking) return;
  checking = true;
  $('check').classList.add('spinning');
  renderList();
  try {
    state.logins = await chrome.runtime.sendMessage({ type: 'check-all' });
  } catch (error) {
    toast(`登录检查失败：${error.message}`, true);
  } finally {
    checking = false;
    $('check').classList.remove('spinning');
    saveSelected(state.selected);
    renderList();
  }
}

async function runImport(fn) {
  try {
    const post = await fn();
    state = await loadState();
    $('import').hidden = true;
    renderPost();
    renderList();
    toast(`已导入：${post.title || '（没有标题）'}`);
  } catch (error) {
    toast(`导入失败：${error.message}`, true);
  }
}

// 事件
$('check').onclick = check;
$('import-toggle').onclick = () => {
  $('import').hidden = !$('import').hidden;
  renderPost();
};
for (const b of document.querySelectorAll('[data-way]')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('[data-way]')) x.classList.toggle('active', x === b);
    for (const p of document.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== b.dataset.way;
  };
}
$('load').onclick = () => {
  const url = $('source').value.trim();
  if (!url) return toast('先填一个地址，或点下面的示例', true);
  runImport(() => importFromUrl(url));
};
$('source').addEventListener('keydown', (e) => e.key === 'Enter' && $('load').click());
for (const b of document.querySelectorAll('[data-example]')) {
  b.onclick = () => {
    $('source').value = b.dataset.example;
    $('load').click();
  };
}
$('paste-use').onclick = () => runImport(() => importFromText($('paste').value, '粘贴的内容'));
$('file-open').onclick = () => open('page', 'import');
$('open-editor').onclick = () => open('page', '');
$('all').onchange = () => {
  const fillable = ADAPTERS.filter((a) => !fillBlocker(a, state));
  for (const a of fillable) $('all').checked ? state.selected.add(a.id) : state.selected.delete(a.id);
  saveSelected(state.selected);
  renderList();
};
$('fill').onclick = async () => {
  const jobs = [...state.selected]
    .map((id) => ADAPTERS.find((a) => a.id === id))
    .filter((a) => a && !fillBlocker(a, state))
    .map((a) => ({ id: a.id, content: fillContent(a, adaptPost(a, state.post, state.overrides[a.id])) }));
  if (!jobs.length) return;
  const { started } = await chrome.runtime.sendMessage({ type: 'fill', jobs });
  toast(started.length ? `开始填写 ${started.length} 个平台` : '这些平台已经在填了');
};

onStateChange((patch) => {
  if (patch.fills) state.fills = patch.fills;
  if (patch.post) state.post = patch.post;
  if (patch.overrides) state.overrides = patch.overrides;
  if (patch.logins && !checking) state.logins = patch.logins;
  if (patch.post || patch.sourceLabel) loadState().then((s) => ((state.sourceLabel = s.sourceLabel), renderPost()));
  renderList();
});

// 上次没跑完的填写：后台还在跑就照常显示；后台已经没在跑（浏览器重启、扩展重载）就标成中断。
const { running = [] } = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => ({}));
for (const [id, f] of Object.entries(state.fills)) {
  if (PHASE_TEXT[f.phase] && !running.includes(id)) state.fills[id] = { ...f, phase: 'failed', error: '上次填写中断了' };
}
$('source').value = state.source || '';
renderPost();
renderList();
check();

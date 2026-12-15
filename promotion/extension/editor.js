/**
 * 发布编辑器：各平台共用一个页面，表单按所选平台适配器的 schema 生成，合规检查也用同一份 schema 和规则。
 * 「通用」页签编辑稿件本身；平台页签里改的字段只对该平台生效（存成该平台的 override）。
 */
import { ADAPTERS, getAdapter } from './adapters/index.js';
import { RULE_TEXT, adaptPost, fillContent } from './core/adapter.js';
import { markdownToHtml } from './core/markdown.js';
import { splitList } from './core/post.js';
import { COMMON_SCHEMA, describeLimit, validate } from './core/schema.js';
import { importFromText, importFromUrl, loadState, onStateChange, saveOverrides, savePost, hasPost, DEFAULT_SOURCE } from './core/store.js';
import { PHASE_TEXT, STATE_TEXT, avatar, el, fillBlocker, rowSubtitle, toast } from './core/view.js';

const $ = (id) => document.getElementById(id);
const len = (s) => [...String(s ?? '')].length;

let state = await loadState();
let current = location.hash.slice(1) || 'common';
let previewMode = 'rendered';
let typing = false; // 正在输入时不重建表单，避免丢失光标
let importOpen = current === 'import';
if (importOpen) current = 'common';

const isCommon = () => current === 'common';
const adapter = () => getAdapter(current);

function adaptedNow() {
  return isCommon() ? null : adaptPost(adapter(), state.post, state.overrides[current]);
}

// ───────── 平台页签 ─────────

function renderTabs() {
  const tabs = [{ id: 'common', name: '通用稿件' }, ...ADAPTERS];
  $('platform-tabs').replaceChildren(
    ...tabs.map((t) => {
      const btn = el('button', `ptab${t.id === current ? ' active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(t.id === current));
      if (t.id === 'common') btn.append(el('span', 'ptab-icon', '稿'));
      else btn.append(avatar(t, 'xs'));
      btn.append(el('span', '', t.name));
      if (t.id !== 'common') {
        const errors = adaptPost(t, state.post, state.overrides[t.id]).issues.filter((i) => i.level === 'error').length;
        const login = state.logins[t.id]?.state;
        if (errors) btn.append(el('span', 'badge bad', String(errors)));
        else if (login && login !== 'logged-in') btn.append(el('span', 'dot warn'));
        btn.title = errors ? `${errors} 个问题要先改` : STATE_TEXT[login ?? 'pending'];
      }
      btn.onclick = () => switchTo(t.id);
      return btn;
    }),
  );
}

function switchTo(id) {
  current = id;
  history.replaceState(null, '', `#${id}`);
  render();
}

// ───────── 表单（按 schema 生成） ─────────

function fieldValue(f) {
  if (isCommon()) return state.post[f.key];
  return adaptedNow().values[f.key];
}
function isOverridden(f) {
  const own = state.overrides[current]?.[f.key];
  return own !== undefined && !(Array.isArray(own) ? !own.length : !String(own).trim());
}

function renderForm() {
  const schema = isCommon() ? COMMON_SCHEMA : adapter().schema;
  const values = isCommon() ? state.post : adaptedNow().values;
  const issues = isCommon() ? validate(COMMON_SCHEMA, values) : adaptedNow().issues;
  $('form-title').textContent = isCommon() ? '通用稿件' : `${adapter().name} 的稿件`;
  $('form-desc').textContent = isCommon()
    ? '所有平台默认用这里的内容。到各平台页签里可以只改那个平台的标题、摘要、标签等。'
    : '默认沿用通用稿件；这里改的只对这个平台生效。标「发布时填」的字段在平台的发布弹窗里由你填，扩展不点发布。';

  const nodes = schema.map((f) => {
    const wrap = el('div', `field${f.type === 'markdown' ? ' field-body' : ''}`);
    wrap.dataset.key = f.key;
    const label = el('div', 'label');
    const name = el('label', 'label-name', f.label);
    name.htmlFor = `f-${f.key}`;
    label.append(name);
    if (f.required) label.append(el('span', 'req', '必填'));
    if (!isCommon()) label.append(el('span', `where ${f.where}`, f.where === 'editor' ? '自动填入' : '发布时填'));
    const limit = describeLimit(f);
    const count = el('span', 'count');
    count.id = `count-${f.key}`;
    label.append(count);
    if (limit) label.append(el('span', 'limit', limit));
    if (!isCommon() && f.shared !== false) {
      const reset = el('button', 'link-btn', '恢复通用');
      reset.type = 'button';
      reset.id = `reset-${f.key}`;
      reset.hidden = !isOverridden(f);
      reset.onclick = () => {
        const own = { ...(state.overrides[current] ?? {}) };
        delete own[f.key];
        state.overrides = { ...state.overrides, [current]: own };
        saveOverrides(state.overrides);
        render();
      };
      label.append(reset);
    }
    wrap.append(label);

    let input;
    const value = fieldValue(f);
    if (f.type === 'textarea' || f.type === 'markdown') {
      input = el('textarea', f.type === 'markdown' ? 'mono' : '');
      input.rows = f.type === 'markdown' ? 18 : 3;
      input.value = value ?? '';
      input.spellcheck = f.type !== 'markdown';
    } else {
      input = el('input');
      input.type = f.type === 'url' ? 'url' : 'text';
      input.value = f.type === 'tags' ? (value ?? []).join(', ') : (value ?? '');
      if (f.type === 'tags') input.placeholder = '逗号或空格分隔';
    }
    input.id = `f-${f.key}`;
    input.addEventListener('input', () => onFieldInput(f, input));
    wrap.append(input);
    if (f.hint) wrap.append(el('p', 'hint', f.hint));
    const errs = el('ul', 'field-issues');
    errs.id = `issues-${f.key}`;
    wrap.append(errs);
    return wrap;
  });
  $('form').replaceChildren(...nodes);
  updateFieldStatus(schema, values, issues);
}

/** 只更新计数和字段下方的问题，不重建输入框。 */
function updateFieldStatus(schema, values, issues) {
  for (const f of schema) {
    const v = values[f.key];
    const count = $(`count-${f.key}`);
    if (count) {
      const n = f.type === 'tags' ? (v ?? []).length : len(v);
      count.textContent = f.type === 'tags' ? `${n} 个` : `${n.toLocaleString('zh-CN')} 字`;
      count.classList.toggle('over', issues.some((i) => i.key === f.key && i.level === 'error'));
    }
    const list = $(`issues-${f.key}`);
    if (list) list.replaceChildren(...issues.filter((i) => i.key === f.key && i.level !== 'info').map((i) => el('li', `issue ${i.level}`, i.text)));
    $(`f-${f.key}`)?.classList.toggle('invalid', issues.some((i) => i.key === f.key && i.level === 'error'));
    const reset = $(`reset-${f.key}`);
    if (reset) reset.hidden = !isOverridden(f);
  }
}

let saveTimer;
function onFieldInput(f, input) {
  const raw = input.value;
  const value = f.type === 'tags' ? splitList(raw) : raw;
  if (isCommon()) state.post = { ...state.post, [f.key]: value };
  else {
    const own = { ...(state.overrides[current] ?? {}) };
    // 和通用稿件一样就不算单独改。
    const common = state.post[f.key];
    const same = f.type === 'tags' ? JSON.stringify(value) === JSON.stringify(common ?? []) : value === (f.key === 'body' ? common : String(common ?? '').trim());
    if (same && f.shared !== false) delete own[f.key];
    else own[f.key] = value;
    state.overrides = { ...state.overrides, [current]: own };
  }
  typing = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (isCommon()) savePost(state.post);
    else saveOverrides(state.overrides);
    typing = false;
  }, 300);
  const schema = isCommon() ? COMMON_SCHEMA : adapter().schema;
  const values = isCommon() ? state.post : adaptedNow().values;
  updateFieldStatus(schema, values, isCommon() ? validate(COMMON_SCHEMA, values) : adaptedNow().issues);
  renderSide();
  renderTabs();
}

// ───────── 右栏：合规检查与预览 ─────────

function renderSide() {
  const a = adaptedNow();
  const issues = isCommon() ? validate(COMMON_SCHEMA, state.post) : a.issues;
  $('rules').textContent = isCommon() ? '' : (adapter().rules ?? []).map((r) => RULE_TEXT[r]).join('；');
  $('issues').replaceChildren(
    ...(issues.length ? issues : [{ level: 'ok', text: isCommon() ? '稿件完整' : '可以填入' }]).map((i) => el('li', `issue ${i.level}`, i.text)),
  );
  const md = isCommon() ? state.post.body : a.markdown;
  const html = isCommon() ? markdownToHtml(md) : a.html;
  const title = isCommon() ? state.post.title : a.values.title;
  const h = el('h1', '', title ?? '');
  const body = el('div');
  body.innerHTML = html; // markdownToHtml 的输出全部经过转义，见 core/markdown.js
  $('preview').replaceChildren(h, body);
  $('source-view').textContent = !isCommon() && adapter().format === 'html' ? html : md;
  $('preview').hidden = previewMode !== 'rendered';
  $('source-view').hidden = previewMode !== 'source';
  renderActionbar();
}

function renderActionbar() {
  const publish = $('publish');
  const f = state.fills[current];
  if (isCommon()) {
    publish.hidden = true;
    $('copy-body').hidden = true;
    $('status').textContent = '在上方选择平台，按平台要求检查后填入。';
    return;
  }
  publish.hidden = false;
  $('copy-body').hidden = false;
  const a = adapter();
  const blocker = fillBlocker(a, state);
  const busy = f && PHASE_TEXT[f.phase];
  publish.disabled = !!blocker || !!busy;
  publish.textContent = busy ? `${PHASE_TEXT[f.phase]}…` : `填入${a.name}编辑器`;
  publish.title = blocker ?? '打开平台编辑器并填好内容，发布按钮由你自己点';
  const sub = rowSubtitle(a, state);
  $('status').textContent = blocker && !f ? blocker : sub.text;
  $('status').className = `status ${blocker && !f ? 'bad' : sub.cls}`;
}

function render() {
  renderTabs();
  if (!typing) renderForm();
  renderSide();
  $('import').hidden = hasPost(state.post) && !importOpen;
}

// ───────── 导入 ─────────

async function runImport(fn) {
  try {
    await fn();
    state = await loadState();
    importOpen = false;
    switchTo('common');
    toast(`已导入：${state.post.title || '（没有标题）'}`);
  } catch (error) {
    toast(`导入失败：${error.message}`, true);
  }
}
$('load').onclick = () => runImport(() => importFromUrl($('source').value.trim() || DEFAULT_SOURCE));
$('source').addEventListener('keydown', (e) => e.key === 'Enter' && $('load').click());
for (const b of document.querySelectorAll('[data-example]')) {
  b.onclick = () => {
    $('source').value = b.dataset.example;
    $('load').click();
  };
}
$('file').addEventListener('change', () => {
  const file = $('file').files?.[0];
  if (file) runImport(async () => importFromText(await file.text(), `本地文件 ${file.name}`));
  $('file').value = '';
});
const drop = $('drop');
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const file = e.dataTransfer?.files?.[0];
  if (file) runImport(async () => importFromText(await file.text(), `本地文件 ${file.name}`));
});
$('paste-use').onclick = () => runImport(() => importFromText($('paste').value, '粘贴的内容'));
$('import-open').onclick = () => {
  importOpen = true;
  $('import').hidden = false;
  $('import').scrollIntoView({ behavior: 'smooth' });
};
$('import-close').onclick = () => {
  importOpen = false;
  render();
};

// ───────── 填入与复制 ─────────

$('publish').onclick = async () => {
  const a = adapter();
  if (fillBlocker(a, state)) return;
  const adapted = adaptPost(a, state.post, state.overrides[a.id]);
  // 编辑器标签页会切到前台；发布按钮由你自己点。
  await chrome.runtime.sendMessage({ type: 'fill', active: true, jobs: [{ id: a.id, content: fillContent(a, adapted) }] });
};
$('copy-body').onclick = async () => {
  const a = adaptedNow();
  try {
    if (adapter().format === 'html') {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([a.html], { type: 'text/html' }), 'text/plain': new Blob([a.markdown], { type: 'text/plain' }) }),
      ]);
    } else await navigator.clipboard.writeText(a.markdown);
    toast('正文已复制');
  } catch (error) {
    toast(`复制失败：${error.message}`, true);
  }
};
$('view-rendered').onclick = () => {
  previewMode = 'rendered';
  $('view-rendered').classList.add('active');
  $('view-source').classList.remove('active');
  renderSide();
};
$('view-source').onclick = () => {
  previewMode = 'source';
  $('view-source').classList.add('active');
  $('view-rendered').classList.remove('active');
  renderSide();
};
$('form').addEventListener('submit', (e) => e.preventDefault());

// 另一个界面（弹出菜单）改了状态、或后台报了进度。
onStateChange((patch) => {
  // 自己刚保存的改动也会触发这里：内容没变就不重建表单，免得打断输入。
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const postChanged = patch.post && !same(patch.post, state.post);
  const overridesChanged = patch.overrides && !same(patch.overrides, state.overrides);
  if (patch.post) state.post = patch.post;
  if (patch.overrides) state.overrides = patch.overrides;
  if (patch.logins) state.logins = patch.logins;
  if (patch.fills) state.fills = patch.fills;
  const formChanged = (postChanged || overridesChanged) && !typing;
  renderTabs();
  if (formChanged) renderForm();
  renderSide();
});
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1) || 'common';
  if (id === 'import') {
    importOpen = true;
    switchTo('common');
  } else switchTo(id);
});

// 上次没跑完的填写：后台已经没在跑就标成中断，免得按钮一直不可用。
const { running = [] } = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => ({}));
for (const [id, f] of Object.entries(state.fills)) {
  if (PHASE_TEXT[f.phase] && !running.includes(id)) state.fills[id] = { ...f, phase: 'failed', error: '上次填写中断了' };
}

$('source').value = state.source;
if (!getAdapter(current) && current !== 'common') current = 'common';
render();

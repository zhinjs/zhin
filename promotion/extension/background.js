import { ADAPTERS, getAdapter } from './adapters/index.js';
import { editorUrl } from './core/adapter.js';
import { fillInPage } from './core/fill-page.js';
import { checkLogin } from './core/login.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 会话存储的读改写全部串行化，避免并发检查/填写时互相覆盖。
 * loginCtx：登录检查得到的上下文（开源中国用户 id、公众号会话 token、博客已登录标签页），只用来拼各自平台的编辑器地址。
 * editorTabs：本扩展打开过的编辑器标签页，重填时复用，避免每次新建草稿。
 */
let sessionChain = Promise.resolve();
function updateSession(key, fn) {
  const run = sessionChain.then(async () => {
    const { [key]: value = {} } = await chrome.storage.session.get(key);
    const next = fn(value);
    await chrome.storage.session.set({ [key]: next });
    return next;
  });
  sessionChain = run.catch(() => {});
  return run;
}
async function readSession(key) {
  await sessionChain;
  const { [key]: value = {} } = await chrome.storage.session.get(key);
  return value;
}

/** 登录检查要用的浏览器能力（注入给 core/login.js 的策略）。 */
const loginDeps = {
  fetch: (url) => fetch(url, { credentials: 'include', redirect: 'follow', signal: AbortSignal.timeout(15_000) }),
  queryTabs: (pattern) => chrome.tabs.query({ url: pattern }),
  runInTab: async (tabId, func, args) => {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func, args }).catch(() => []);
    return frame?.result === true;
  },
};

async function checkAll() {
  const results = await Promise.all(ADAPTERS.map((a) => checkLogin(a, loginDeps)));
  // 收齐后一次写入；退出登录的平台把旧上下文清掉。
  await updateSession('loginCtx', () => Object.fromEntries(results.filter((r) => r.ctx).map((r) => [r.id, r.ctx])));
  const logins = Object.fromEntries(results.map(({ ctx: _ctx, ...r }) => [r.id, { ...r, at: Date.now() }]));
  await chrome.storage.local.set({ logins });
  return logins;
}

/** 等标签页加载完成；标签页被关闭或超时则失败，所有路径都会移除监听器。 */
function waitForComplete(tabId, { timeoutMs = 30_000, navigating = false } = {}) {
  return new Promise((resolve, reject) => {
    // 刚发起导航时旧页面可能还报 complete：先等到 loading，再等 complete。
    let started = !navigating;
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(startTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      fn();
    };
    const onUpdated = (id, info) => {
      if (id !== tabId) return;
      if (info.status === 'loading') started = true;
      if (started && info.status === 'complete') finish(resolve);
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(() => reject(new Error('编辑器标签页被关掉了')));
    };
    const timer = setTimeout(() => finish(() => reject(new Error('编辑器加载超时'))), timeoutMs);
    const checkNow = () =>
      chrome.tabs.get(tabId).then(
        (tab) => tab.status === 'complete' && finish(resolve),
        () => {},
      );
    // 导航 5 秒还没开始（比如地址没变），就按当前状态继续。
    const startTimer = setTimeout(() => {
      started = true;
      checkNow();
    }, navigating ? 5000 : 0);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

// 进度写入串行化，避免并发的 get/set 互相覆盖。
let progressChain = Promise.resolve();
function progress(id, patch) {
  progressChain = progressChain.then(async () => {
    const { fills = {} } = await chrome.storage.local.get('fills');
    fills[id] = { ...(patch.phase === 'queued' ? {} : fills[id]), ...patch, at: Date.now() };
    await chrome.storage.local.set({ fills });
    chrome.runtime.sendMessage({ type: 'fill-progress', id, fill: fills[id] }).catch(() => {});
  });
  return progressChain;
}

/** 标签页里有没有这个平台的正文编辑器（含 iframe）。 */
async function hasEditor(tabId, adapter) {
  const frames = await chrome.scripting
    .executeScript({
      target: { tabId, allFrames: !!adapter.frame },
      func: (sel) => !!document.querySelector(sel),
      args: [adapter.fill.body.sel],
    })
    .catch(() => []);
  return frames.some((f) => f.result);
}

async function inject(tabId, adapter, content) {
  // iframe 里的编辑器可能比顶层页面晚挂载：拿不到任何结果就再试几次。
  for (let attempt = 0; attempt < 8; attempt++) {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: !!adapter.frame },
      world: 'MAIN',
      func: fillInPage,
      args: [adapter.fill, content, adapter.frame ?? null],
    });
    const hit = frames.map((f) => f.result).find(Boolean);
    if (hit) return hit;
    await sleep(1500);
  }
  throw new Error('没找到编辑器所在的页面');
}

const bad = (v) => v === 'failed' || v === 'missing';
const good = (r) => Object.entries(r).every(([k, v]) => k === 'errors' || k === 'publish' || !bad(v));

/** 找可复用的标签页：博客用登录过的那个；其他平台用本扩展上次打开的编辑器。 */
async function reusableTab(adapter) {
  const tabId = adapter.reuseTab ? (await readSession('loginCtx'))[adapter.id]?.tabId : (await readSession('editorTabs'))[adapter.id];
  if (tabId === undefined) return null;
  return chrome.tabs.get(tabId).catch(() => null);
}

async function fillOne(adapter, content, { active }) {
  const ctx = (await readSession('loginCtx'))[adapter.id] ?? {};
  const url = editorUrl(adapter, ctx);
  await progress(adapter.id, { phase: 'opening' });

  let tab = await reusableTab(adapter);
  let navigating = false;
  if (tab?.url && new URL(tab.url).host === new URL(url).host) {
    // 还停在编辑器上就原地重填（覆盖同一篇草稿）；已经离开编辑器就在这个标签页里重新打开编辑器。
    if (tab.status !== 'complete' || !(await hasEditor(tab.id, adapter))) {
      tab = await chrome.tabs.update(tab.id, { url });
      navigating = true;
    }
    if (active) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    }
  } else {
    tab = await chrome.tabs.create({ url, active });
    navigating = true;
  }
  if (!adapter.reuseTab) await updateSession('editorTabs', (t) => ({ ...t, [adapter.id]: tab.id }));

  await waitForComplete(tab.id, { navigating });
  await progress(adapter.id, { phase: 'filling', tabId: tab.id });
  let result = await inject(tab.id, adapter, content);
  if (!good(result) && !active) {
    // 后台标签页里有的编辑器不完整渲染：切到前台再填一次。
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(1500);
    result = await inject(tab.id, adapter, content);
  }
  await progress(adapter.id, { phase: good(result) ? 'done' : 'partial', tabId: tab.id, result });
}

const running = new Set();
let queue = Promise.resolve();
/** 依次填写：同时打开太多编辑器容易触发平台风控，也不好看清进度。同一平台已在队列里就跳过。 */
function fillMany(jobs, { active = false } = {}) {
  const fresh = jobs.filter((job) => !running.has(job.id));
  for (const job of fresh) {
    running.add(job.id);
    void progress(job.id, { phase: 'queued' });
  }
  queue = queue.then(async () => {
    for (const job of fresh) {
      const adapter = getAdapter(job.id);
      try {
        if (!adapter?.fill) throw new Error('这个平台还不支持自动填写');
        await fillOne(adapter, job.content, { active });
      } catch (error) {
        await progress(job.id, { phase: 'failed', error: error instanceof Error ? error.message : String(error) });
      } finally {
        running.delete(job.id);
      }
    }
  });
  return fresh.map((j) => j.id);
}

async function openTab(id, kind) {
  if (kind === 'page') {
    // 发布编辑器已经开着就切过去并换到对应页签，否则新开。
    const url = chrome.runtime.getURL(`editor.html${id ? `#${id}` : ''}`);
    const [ctx] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).then((all) =>
      all.filter((c) => c.documentUrl?.startsWith(chrome.runtime.getURL('editor.html'))),
    );
    if (ctx?.tabId >= 0) {
      const tab = await chrome.tabs.update(ctx.tabId, { url, active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else await chrome.tabs.create({ url });
    return;
  }
  const adapter = getAdapter(id);
  if (!adapter) return;
  if (kind === 'editor') {
    const tab = await reusableTab(adapter);
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
    const ctx = (await readSession('loginCtx'))[id] ?? {};
    const created = await chrome.tabs.create({ url: editorUrl(adapter, ctx) });
    if (!adapter.reuseTab) await updateSession('editorTabs', (t) => ({ ...t, [id]: created.id }));
    return;
  }
  const url = kind === 'setup' ? adapter.setupUrl : adapter.loginUrl;
  if (url) await chrome.tabs.create({ url });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  switch (message?.type) {
    case 'check-all':
      checkAll().then(sendResponse);
      return true;
    case 'fill':
      sendResponse({ started: fillMany(message.jobs ?? [], { active: !!message.active }) });
      return false;
    case 'status':
      sendResponse({ running: [...running] });
      return false;
    case 'open':
      openTab(message.id, message.kind).then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});

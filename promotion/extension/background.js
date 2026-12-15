import { ADAPTERS, getAdapter } from './adapters/index.js';
import { editorUrl } from './core/adapter.js';
import { fillInPage } from './core/fill-page.js';

const APP_URL = chrome.runtime.getURL('app.html');

/** 点扩展图标：打开发布台（已打开就切过去）。发布台是普通标签页，切到编辑器时不会像弹窗那样关掉。 */
chrome.action.onClicked.addListener(async () => {
  const [ctx] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [APP_URL] });
  if (ctx?.tabId !== undefined && ctx.tabId >= 0) {
    const tab = await chrome.tabs.update(ctx.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else await chrome.tabs.create({ url: APP_URL });
});

// 登录检查得到的上下文（开源中国用户 id、公众号 token），只留在内存和会话存储里。
async function loadCtx() {
  const { loginCtx = {} } = await chrome.storage.session.get('loginCtx');
  return loginCtx;
}
async function saveCtx(id, ctx) {
  const all = await loadCtx();
  all[id] = ctx;
  await chrome.storage.session.set({ loginCtx: all });
}

/** 已打开、并且还在该平台站点上的编辑器标签页（本扩展打开过的）。 */
async function trackedTab(id) {
  const { editorTabs = {} } = await chrome.storage.session.get('editorTabs');
  const tabId = editorTabs[id];
  if (tabId === undefined) return null;
  return chrome.tabs.get(tabId).catch(() => null);
}
async function trackTab(id, tabId) {
  const { editorTabs = {} } = await chrome.storage.session.get('editorTabs');
  editorTabs[id] = tabId;
  await chrome.storage.session.set({ editorTabs });
}

async function checkLogin(adapter) {
  const login = adapter.login ?? { kind: 'none' };
  const done = (state, extra = {}) => ({ id: adapter.id, state, ...extra });
  try {
    if (login.kind === 'none') return done('unknown');
    if (login.kind === 'tab') {
      // 登录态只在某个标签页的 sessionStorage 里：逐个看已打开的该站点标签页，只取「有没有」这个布尔值。
      const tabs = await chrome.tabs.query({ url: login.match });
      for (const tab of tabs) {
        const [frame] = await chrome.scripting
          .executeScript({ target: { tabId: tab.id }, func: (key) => !!sessionStorage.getItem(key), args: [login.key] })
          .catch(() => []);
        if (frame?.result) {
          await saveCtx(adapter.id, { tabId: tab.id });
          return done('logged-in');
        }
      }
      return done(tabs.length ? 'logged-out' : 'need-tab', { detail: tabs.length ? '已打开的博客标签页都没登录' : '没有打开博客后台' });
    }
    const res = await fetch(login.url, { credentials: 'include', redirect: 'follow', signal: AbortSignal.timeout(15_000) });
    if (res.status === 401 || res.status === 403) return done('logged-out', { detail: `HTTP ${res.status}` });
    if (!res.ok) return done('error', { detail: `HTTP ${res.status}` });
    if (login.kind === 'json') {
      const json = await res.json().catch(() => null);
      if (!json) return done('error', { detail: '返回的不是 JSON' });
      const verdict = login.test(json);
      return done(verdict === true ? 'logged-in' : verdict === false ? 'logged-out' : verdict);
    }
    if (login.kind === 'redirect') {
      const m = login.loggedIn.exec(res.url);
      if (!m) return done('logged-out');
      await saveCtx(adapter.id, { ...m.groups });
      return done('logged-in');
    }
    if (login.kind === 'html') return done(login.loggedIn.test(await res.text()) ? 'logged-in' : 'logged-out');
    return done('unknown');
  } catch (error) {
    return done('error', { detail: error instanceof Error ? error.message : String(error) });
  }
}

async function checkAll() {
  const results = await Promise.all(ADAPTERS.map(checkLogin));
  const logins = Object.fromEntries(results.map((r) => [r.id, { ...r, at: Date.now() }]));
  await chrome.storage.local.set({ logins });
  return logins;
}

/** 等标签页加载完成；标签页被关闭或超时则失败，三条路径都会移除监听器。 */
function waitForComplete(tabId, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        cleanup();
        resolve();
      }
    };
    const onRemoved = (id) => {
      if (id === tabId) {
        cleanup();
        reject(new Error('编辑器标签页被关掉了'));
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('编辑器加载超时'));
    }, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === 'complete') {
          cleanup();
          resolve();
        }
      },
      () => {},
    );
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
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('没找到编辑器所在的页面');
}

const good = (r) => r.body !== 'failed' && r.body !== 'missing' && r.title !== 'failed' && r.title !== 'missing';

async function fillOne(adapter, content, appTabId) {
  const ctx = (await loadCtx())[adapter.id] ?? {};
  const url = editorUrl(adapter, ctx);
  await progress(adapter.id, { phase: 'opening' });

  // 复用：博客复用已登录的那个标签页；其他平台复用本扩展上次打开、仍停在该站点的编辑器标签页，避免每次新建草稿。
  let tab = adapter.reuseTab && ctx.tabId !== undefined ? await chrome.tabs.get(ctx.tabId).catch(() => null) : await trackedTab(adapter.id);
  if (tab?.url && new URL(tab.url).host === new URL(url).host) {
    // 还停在编辑器上就原地重填（覆盖同一篇草稿）；已经离开编辑器就在这个标签页里重新打开编辑器。
    if (tab.status !== 'complete' || !(await hasEditor(tab.id, adapter))) {
      tab = await chrome.tabs.update(tab.id, { url });
      // update 返回时旧页面可能还显示 complete，等导航真正开始。
      await new Promise((r) => setTimeout(r, 500));
    }
  } else tab = await chrome.tabs.create({ url, active: false });
  await trackTab(adapter.id, tab.id);

  await waitForComplete(tab.id);
  await progress(adapter.id, { phase: 'filling', tabId: tab.id });
  let result = await inject(tab.id, adapter, content);
  if (!good(result)) {
    // 后台标签页里有的编辑器不完整渲染：切到前台再填一次，填完切回发布台。
    await chrome.tabs.update(tab.id, { active: true });
    await new Promise((r) => setTimeout(r, 1500));
    result = await inject(tab.id, adapter, content);
    if (appTabId !== undefined) await chrome.tabs.update(appTabId, { active: true }).catch(() => {});
  }
  await progress(adapter.id, { phase: good(result) ? 'done' : 'partial', tabId: tab.id, result });
}

let queue = Promise.resolve();
function fillMany(jobs, appTabId) {
  for (const job of jobs) void progress(job.id, { phase: 'queued' });
  // 一个接一个填：同时打开太多编辑器容易触发平台风控，也不好看清进度。
  queue = queue.then(async () => {
    for (const job of jobs) {
      const adapter = getAdapter(job.id);
      if (!adapter?.fill) {
        await progress(job.id, { phase: 'failed', error: '这个平台还不支持自动填写' });
        continue;
      }
      try {
        await fillOne(adapter, job.content, appTabId);
      } catch (error) {
        await progress(job.id, { phase: 'failed', error: error instanceof Error ? error.message : String(error) });
      }
    }
  });
  return queue;
}

async function openTab(id, kind) {
  const adapter = getAdapter(id);
  if (!adapter) return;
  if (kind === 'editor') {
    const tab = (adapter.reuseTab ? null : await trackedTab(id)) ?? null;
    const ctx = (await loadCtx())[id] ?? {};
    const reuse = adapter.reuseTab && ctx.tabId !== undefined ? await chrome.tabs.get(ctx.tabId).catch(() => null) : tab;
    if (reuse) {
      await chrome.tabs.update(reuse.id, { active: true });
      await chrome.windows.update(reuse.windowId, { focused: true });
      return;
    }
    const created = await chrome.tabs.create({ url: editorUrl(adapter, ctx) });
    if (!adapter.reuseTab) await trackTab(id, created.id);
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
      fillMany(message.jobs ?? [], sender.tab?.id);
      sendResponse({ ok: true });
      return false;
    case 'open':
      openTab(message.id, message.kind).then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});

import { PLATFORMS, looksLikeLoginPage } from './platforms.js';

async function checkLogin(platform) {
  const { kind, url, loggedIn } = platform.loginCheck;
  if (kind === 'manual') return { id: platform.id, state: 'manual' };
  try {
    const res = await fetch(url, { credentials: 'include', redirect: 'follow', signal: AbortSignal.timeout(15_000) });
    if (kind === 'json') {
      if (!res.ok) return { id: platform.id, state: 'logged-out' };
      const json = await res.json().catch(() => null);
      return { id: platform.id, state: loggedIn(json) ? 'logged-in' : 'logged-out' };
    }
    if (looksLikeLoginPage(res.url) || res.status === 401) return { id: platform.id, state: 'logged-out' };
    // 403 等多半是风控挑战页（如 Cloudflare），判断不了登录状态。
    if (!res.ok) return { id: platform.id, state: 'error', detail: `HTTP ${res.status}` };
    return { id: platform.id, state: 'logged-in' };
  } catch (error) {
    return { id: platform.id, state: 'error', detail: String(error) };
  }
}

/** 在编辑器页面里找标题框并填入标题；不点击任何发布按钮。 */
function fillTitle(title) {
  const candidates = [...document.querySelectorAll('input:not([type=search]):not([type=hidden]), textarea')].filter((el) => {
    const hint = `${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.name ?? ''} ${el.className ?? ''}`;
    return /标题|title/i.test(hint) && !/search|搜索/i.test(hint) && el.getClientRects().length > 0;
  });
  const el = candidates[0];
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, title);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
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
        reject(new Error('编辑器标签页已关闭'));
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

/** popup 会在新标签页激活时关闭，所以结果存起来并用角标提示。 */
async function report(result) {
  const { results = {} } = await chrome.storage.local.get('results');
  results[result.id] = { ...result, at: Date.now() };
  await chrome.storage.local.set({ results });
  await chrome.action.setBadgeText({ text: result.titleFilled ? '✓' : '!' });
  await chrome.action.setBadgeBackgroundColor({ color: result.titleFilled ? '#15803d' : '#b91c1c' });
  return result;
}

async function openEditor(platform, title) {
  const tab = await chrome.tabs.create({ url: platform.editor, active: true });
  await waitForComplete(tab.id);
  // 编辑器多为前端渲染，给它一点时间挂载。
  await new Promise((r) => setTimeout(r, 2500));
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillTitle, args: [title] });
  return report({ id: platform.id, titleFilled: result?.result === true });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.type === 'check-all') {
    Promise.all(PLATFORMS.map(checkLogin)).then(sendResponse);
    return true;
  }
  if (message?.type === 'open-editor') {
    const platform = PLATFORMS.find((p) => p.id === message.id);
    if (!platform) return false;
    openEditor(platform, String(message.title ?? '')).then(sendResponse, (e) =>
      report({ id: message.id, titleFilled: false, error: e instanceof Error ? e.message : String(e) }).then(sendResponse),
    );
    return true;
  }
  return false;
});

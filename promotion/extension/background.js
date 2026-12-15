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
  const candidates = [...document.querySelectorAll('input, textarea')].filter((el) => {
    const hint = `${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.name ?? ''} ${el.className ?? ''}`;
    return /标题|title/i.test(hint) && el.offsetParent !== null;
  });
  const el = candidates[0];
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, title);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

async function openEditor(platform, title) {
  const tab = await chrome.tabs.create({ url: platform.editor, active: true });
  await new Promise((resolve) => {
    const listener = (id, info) => {
      if (id === tab.id && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
  // 编辑器多为前端渲染，给它一点时间挂载。
  await new Promise((r) => setTimeout(r, 2500));
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillTitle, args: [title] });
  return { id: platform.id, titleFilled: result?.result === true };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'check-all') {
    Promise.all(PLATFORMS.map(checkLogin)).then(sendResponse);
    return true;
  }
  if (message?.type === 'open-editor') {
    const platform = PLATFORMS.find((p) => p.id === message.id);
    if (!platform) return false;
    openEditor(platform, message.title).then(sendResponse, (e) => sendResponse({ id: message.id, error: String(e) }));
    return true;
  }
  return false;
});

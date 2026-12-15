import { fillPost } from './fill.js';
import { PLATFORMS, looksLikeLoginPage, markdownToHtml } from './platforms.js';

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
  const ok = result.titleFilled && (result.bodyFilled || !PLATFORMS.find((p) => p.id === result.id)?.fill);
  await chrome.action.setBadgeText({ text: ok ? '✓' : '!' });
  await chrome.action.setBadgeBackgroundColor({ color: ok ? '#15803d' : '#b91c1c' });
  return result;
}

async function openEditor(platform, post) {
  const tab = await chrome.tabs.create({ url: platform.editor, active: true });
  await waitForComplete(tab.id);
  // 编辑器多为前端渲染，给它一点时间挂载。
  await new Promise((r) => setTimeout(r, 3000));
  const frames = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    world: 'MAIN',
    func: fillPost,
    args: [platform.fill ?? null, post.title, post.body, markdownToHtml(post.body)],
  });
  const merged = { title: false, body: false, publish: false };
  for (const frame of frames) {
    const r = frame?.result;
    if (!r) continue;
    merged.title ||= r.title;
    merged.body ||= r.body;
    merged.publish ||= r.publish;
    if (r.bodyError) merged.bodyError = r.bodyError;
  }
  return report({
    id: platform.id,
    titleFilled: merged.title,
    bodyFilled: merged.body,
    publishFound: merged.publish,
    ...(merged.bodyError ? { error: merged.bodyError } : {}),
  });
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
    const post = { title: String(message.title ?? ''), body: String(message.body ?? '') };
    openEditor(platform, post).then(sendResponse, (e) =>
      report({ id: message.id, titleFilled: false, error: e instanceof Error ? e.message : String(e) }).then(sendResponse),
    );
    return true;
  }
  return false;
});

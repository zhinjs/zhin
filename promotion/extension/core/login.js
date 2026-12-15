/**
 * 登录检查策略注册表。适配器在 `login.kind` 里选一种策略；新增一种检查方式只需要在这里加一项。
 * 策略只回答「登没登录」，必要时带回打开编辑器要用的上下文（用户 id、会话 token、标签页 id），从不读取或保存密码、Cookie。
 *
 * 浏览器能力通过 deps 注入，方便测试：
 *   deps.fetch(url)            带 Cookie 请求（扩展后台的 fetch）
 *   deps.queryTabs(pattern)    查已打开的标签页
 *   deps.runInTab(tabId, fn, args)  在标签页里执行一个返回布尔值的函数
 *
 * 结果：{ state: 'logged-in' | 'logged-out' | 'setup' | 'need-tab' | 'error' | 'unknown', detail?, ctx? }
 */

const verdictState = (v) => (v === true ? 'logged-in' : v === false ? 'logged-out' : v);

export const LOGIN_STRATEGIES = {
  /** 请求一个 JSON 接口，由 test(json) 判断；ctx(json) 取打开编辑器要用的信息。 */
  async json(login, deps) {
    const res = await deps.fetch(login.url);
    const early = httpState(res);
    if (early) return early;
    const json = await res.json().catch(() => null);
    if (!json) return { state: 'error', detail: '返回的不是 JSON' };
    const state = verdictState(login.test(json));
    return state === 'logged-in' && login.ctx ? { state, ctx: login.ctx(json) } : { state };
  },
  /** 服务端跳转：最终地址匹配 loggedIn 即已登录，命名捕获组作为 ctx。只认 HTTP 跳转，页面脚本里的跳转看不到。 */
  async redirect(login, deps) {
    const res = await deps.fetch(login.url);
    const early = httpState(res);
    if (early) return early;
    const m = login.loggedIn.exec(res.url);
    return m ? { state: 'logged-in', ctx: { ...m.groups } } : { state: 'logged-out' };
  },
  /** 页面源码匹配 loggedIn 即已登录（没有可用接口时用）。 */
  async html(login, deps) {
    const res = await deps.fetch(login.url);
    const early = httpState(res);
    if (early) return early;
    return { state: login.loggedIn.test(await res.text()) ? 'logged-in' : 'logged-out' };
  },
  /** 登录态只在某个标签页的 sessionStorage 里：逐个看已打开的该站点标签页，只取「有没有」。 */
  async tab(login, deps) {
    const tabs = await deps.queryTabs(login.match);
    for (const tab of tabs) {
      if (await deps.runInTab(tab.id, (key) => !!sessionStorage.getItem(key), [login.key])) return { state: 'logged-in', ctx: { tabId: tab.id } };
    }
    return tabs.length
      ? { state: 'logged-out', detail: '打开的页面都没登录' }
      : { state: 'need-tab', detail: '登录只在登录过的那个标签页里有效，先打开后台登录' };
  },
};

function httpState(res) {
  if (res.status === 401 || res.status === 403) return { state: 'logged-out', detail: `HTTP ${res.status}` };
  if (!res.ok) return { state: 'error', detail: `HTTP ${res.status}` };
  return null;
}

export async function checkLogin(adapter, deps) {
  const login = adapter.login;
  const strategy = login && LOGIN_STRATEGIES[login.kind];
  if (!strategy) return { id: adapter.id, state: 'unknown' };
  try {
    return { id: adapter.id, ...(await strategy(login, deps)) };
  } catch (error) {
    return { id: adapter.id, state: 'error', detail: error instanceof Error ? error.message : String(error) };
  }
}

import { checkLogin } from '../core/login.js';

const res = (status, body, url = 'https://x/') => ({
  status,
  ok: status >= 200 && status < 300,
  url,
  json: async () => body,
  text: async () => String(body),
});

describe('login strategies', () => {
  it('json: maps verdicts and extracts context only when logged in', async () => {
    const adapter = { id: 'a', login: { kind: 'json', url: 'u', test: (j) => j.ok, ctx: (j) => ({ uid: j.uid }) } };
    expect(await checkLogin(adapter, { fetch: async () => res(200, { ok: true, uid: 1 }) })).toEqual({ id: 'a', state: 'logged-in', ctx: { uid: 1 } });
    expect(await checkLogin(adapter, { fetch: async () => res(200, { ok: false }) })).toEqual({ id: 'a', state: 'logged-out' });
    expect((await checkLogin(adapter, { fetch: async () => res(401, null) })).state).toBe('logged-out');
    expect((await checkLogin(adapter, { fetch: async () => res(502, null) })).state).toBe('error');
    expect((await checkLogin(adapter, { fetch: async () => { throw new Error('offline'); } })).detail).toBe('offline');
  });

  it('redirect: matches the final URL and keeps named groups', async () => {
    const adapter = { id: 'w', login: { kind: 'redirect', url: 'u', loggedIn: /token=(?<token>\d+)/ } };
    expect(await checkLogin(adapter, { fetch: async () => res(200, '', 'https://mp/cgi-bin/home?token=9') })).toEqual({ id: 'w', state: 'logged-in', ctx: { token: '9' } });
    expect((await checkLogin(adapter, { fetch: async () => res(200, '', 'https://mp/') })).state).toBe('logged-out');
  });

  it('tab: looks for a logged-in tab, or asks to open one', async () => {
    const adapter = { id: 'b', login: { kind: 'tab', match: 'https://b/*', key: 'k' } };
    const deps = (tabs, loggedIn) => ({ queryTabs: async () => tabs, runInTab: async (id) => loggedIn.includes(id) });
    expect(await checkLogin(adapter, deps([{ id: 1 }, { id: 2 }], [2]))).toEqual({ id: 'b', state: 'logged-in', ctx: { tabId: 2 } });
    expect((await checkLogin(adapter, deps([{ id: 1 }], []))).state).toBe('logged-out');
    expect((await checkLogin(adapter, deps([], []))).state).toBe('need-tab');
  });

  it('unknown strategies report unknown instead of throwing', async () => {
    expect(await checkLogin({ id: 'z', login: { kind: 'nope' } }, {})).toEqual({ id: 'z', state: 'unknown' });
  });
});

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationRef } from '@zhin.js/im-contract';
import searchCommand from '../commands/点歌/[keyword]/index.ts';
import loginCommand from '../commands/login/[platform]/index.ts';
import selectionMiddleware from '../middlewares/music-selection/index.ts';
import {
  MUSIC_REQUEST_TIMEOUT_MS,
  MusicRequestError,
  describeMusicError,
  musicRequest,
} from '../src/http.js';
import { searchMusic, shareMusicDetail } from '../src/music-lib.js';
import { MusicSearchSessions, sessionKey } from '../src/session.js';
import { createMusicServices } from '../src/sources/index.js';
import { CredentialStore, createInMemoryCredentialDb } from '../src/credential-store.js';
import { NeteaseLoginProvider } from '../src/login/netease.js';
import { QQLoginProvider } from '../src/login/qq.js';
import { QrLoginRuntime } from '../src/login/index.js';
import type { MusicSource } from '../src/types.js';

const conversation: ConversationRef = { endpoint: { adapter: 'test', id: 'ep' }, kind: 'group', id: 'chat' };

function timeoutError(): DOMException {
  return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
}

/** `fetch` that never answers on its own and only settles when its signal aborts. */
function hangingFetch() {
  return vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return; // a request without a signal would hang forever — the bug this suite guards
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('musicRequest', () => {
  let server: Server | undefined;
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function listen(handler: Parameters<typeof createServer>[0]): Promise<string> {
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api`;
  }

  it('reports a refused connection as a network error', async () => {
    const url = await listen(() => {});
    server!.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    await expect(musicRequest(url, {}, (r) => r.json(), 1_000)).rejects.toMatchObject({ kind: 'network' });
  });

  it('gives up on a server that never answers', async () => {
    const url = await listen(() => { /* never respond */ });
    const started = Date.now();
    const error = await musicRequest(url, { method: 'GET' }, (r) => r.json(), 50).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MusicRequestError);
    expect(error).toMatchObject({ kind: 'timeout', timeoutMs: 50 });
    expect((error as MusicRequestError).host).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('also bounds reading a body that stalls after the headers', async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"data":');
      // never end the body
    });
    const error = await musicRequest(url, { method: 'GET' }, (r) => r.json(), 50).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'MusicRequestError', kind: 'timeout' });
  });

  it('returns the parsed body when the server answers in time', async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await expect(musicRequest(url, { method: 'GET' }, (r) => r.json(), 1_000)).resolves.toEqual({ ok: true });
  });

  it('reports connection failures as network errors and leaves parse errors alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) });
    }));
    await expect(musicRequest('https://u.y.qq.com/x', {}, (r) => r.json())).rejects.toMatchObject({
      kind: 'network',
      host: 'u.y.qq.com',
    });

    // A request the runtime rejects up front (e.g. a non-Latin-1 cookie) is not a network outage.
    const invalidHeader = new TypeError('Cannot convert argument to a ByteString');
    vi.stubGlobal('fetch', vi.fn(async () => { throw invalidHeader; }));
    await expect(musicRequest('https://u.y.qq.com/x', {}, (r) => r.json())).rejects.toBe(invalidHeader);

    vi.stubGlobal('fetch', vi.fn(async () => ({}) as Response));
    await expect(
      musicRequest('https://u.y.qq.com/x', {}, async () => { throw new SyntaxError('bad json'); }),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  it('passes a caller abort through unchanged', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const controller = new AbortController();
    const pending = musicRequest('https://u.y.qq.com/x', { signal: controller.signal }, (r) => r.json());
    const reason = new Error('stop');
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it('describes errors in the requested language', () => {
    const timeout = new MusicRequestError('timeout', 'u.y.qq.com', 10_000);
    expect(describeMusicError(timeout)).toBe('请求 u.y.qq.com 超时（10 秒无响应），请稍后再试');
    expect(describeMusicError(timeout, 'en')).toBe('u.y.qq.com did not respond within 10s. Try again later.');
    expect(describeMusicError(new MusicRequestError('network', 'u.y.qq.com', 10_000))).toBe('无法连接 u.y.qq.com，请检查网络后再试');
    expect(describeMusicError(new Error('Music not found'))).toBe('Music not found');
  });
});

describe('music sources under a stalled API', () => {
  const sources: MusicSource[] = ['qq', 'netease', 'kuwo', 'kugou'];

  it('sends every request with an abort signal', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const services = createMusicServices(new CredentialStore(createInMemoryCredentialDb()));
    for (const source of sources) {
      void services[source].search('x').catch(() => {});
      void services[source].getDetail('1').catch(() => {});
    }
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(sources.length * 2));
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each(sources)('%s search reports a timeout instead of "no results"', async (source) => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw timeoutError(); }));
    const services = createMusicServices(new CredentialStore(createInMemoryCredentialDb()));
    const runtime = { services } as never;
    const result = await searchMusic(runtime, '晴天', source, 5, 'zh-CN');
    expect(result.success).toBe(false);
    expect(result).toMatchObject({ source, error: expect.stringContaining('超时') });
  });

  it.each(sources)('%s detail reports a timeout', async (source) => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw timeoutError(); }));
    const services = createMusicServices(new CredentialStore(createInMemoryCredentialDb()));
    const result = await shareMusicDetail({ services } as never, '1', source, 'en');
    expect(result).toEqual({ success: false, error: expect.stringContaining(`within ${MUSIC_REQUEST_TIMEOUT_MS / 1000}s`) });
  });

  it('keeps returning an empty list when the API answers with garbage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => { throw new SyntaxError('bad'); }, text: async () => '<html>' })));
    const services = createMusicServices(new CredentialStore(createInMemoryCredentialDb()));
    for (const source of sources) {
      await expect(services[source].search('x')).resolves.toEqual([]);
    }
  });
});

describe('user-facing replies on timeout', () => {
  it('点歌 says the search timed out', async () => {
    const runtime = {
      sessions: new MusicSearchSessions(),
      services: { qq: { search: async () => { throw new MusicRequestError('timeout', 'u.y.qq.com', 10_000); } } },
    };
    const input = { content: '', conversation, sender: { id: 'user' }, $reply: vi.fn() };
    const reply = await searchCommand.execute({
      input, use: () => runtime, config: {}, params: { keyword: '晴天' }, locale: 'zh-CN', formatCommand: (p: string) => `/${p}`,
    } as never);
    expect(reply).toBe('[QQ音乐] 搜索失败：请求 u.y.qq.com 超时（10 秒无响应），请稍后再试');
    expect(runtime.sessions.get(sessionKey(conversation, 'user'))).toBeUndefined();
  });

  it('selecting a song says loading it timed out', async () => {
    const sessions = new MusicSearchSessions();
    const key = sessionKey(conversation, 'user');
    sessions.set(key, { keyword: '晴天', locale: 'zh-CN', results: [{ id: '1', source: 'kugou', title: '晴天', url: '' }] });
    const runtime = {
      sessions,
      services: { kugou: { getDetail: async () => { throw new MusicRequestError('timeout', 'wwwapi.kugou.com', 10_000); } } },
    };
    const input = { content: '1', conversation, sender: { id: 'user' }, $reply: vi.fn(async () => {}) };
    await selectionMiddleware.handle({ use: () => runtime, input } as never, vi.fn());
    expect(input.$reply).toHaveBeenCalledWith('[酷狗] 获取"晴天"播放信息失败：请求 wwwapi.kugou.com 超时（10 秒无响应），请稍后再试');
  });

  it('login says getting the QR code timed out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw timeoutError(); }));
    const logins = new QrLoginRuntime(new CredentialStore(createInMemoryCredentialDb()));
    const input = { content: '', conversation, sender: { id: 'owner' }, $reply: vi.fn() };
    const reply = await loginCommand.execute({
      input, use: () => ({ logins }), params: { platform: 'netease' }, locale: 'zh-CN', formatCommand: (p: string) => `/${p}`,
    } as never);
    expect(reply).toBe('[网易云] 获取二维码失败：请求 music.163.com 超时（10 秒无响应），请稍后再试');
  });

  it('QR polling turns a timeout into a readable error status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw timeoutError(); }));
    await expect(new NeteaseLoginProvider().pollQr({ unikey: 'k' })).resolves.toEqual({
      status: 'error',
      message: '轮询失败：请求 music.163.com 超时（10 秒无响应），请稍后再试',
    });
    await expect(new QQLoginProvider().pollQr({ ptqrtoken: '1', qrsig: 's', loginSig: '' }, 'en')).resolves.toEqual({
      status: 'error',
      message: 'Login polling failed: ssl.ptlogin2.qq.com did not respond within 10s. Try again later.',
    });
  });

  it('QQ login keeps a timed-out redirect inside the poll result', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      if (String(input).includes('ptqrlogin')) {
        return { status: 200, headers: new Headers(), text: async () => "ptuiCB('0','0','https://ssl.ptlogin2.graph.qq.com/check_sig?x=1','0','登录成功！')" } as unknown as Response;
      }
      throw timeoutError();
    }));
    await expect(new QQLoginProvider().pollQr({ ptqrtoken: '1', qrsig: 's', loginSig: '' })).resolves.toEqual({
      status: 'error',
      message: '轮询失败：请求 ssl.ptlogin2.graph.qq.com 超时（10 秒无响应），请稍后再试',
    });
  });
});

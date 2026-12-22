import { creatingEvent, withRequestTimeout } from '../src/fetch-timeout.js';
import { OAuthTokenManager } from '../src/token-manager.js';

/** Never answers; ends only through its abort signal. */
const stalled = vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
}));

describe('calendar request timeout', () => {
  it('turns a stalled request into a calendar error', async () => {
    await expect(withRequestTimeout(stalled as never, 20)('https://calendar.example/')).rejects.toMatchObject({ name: 'CalendarError', code: 'timeout' });
  });

  it('warns that a timed out create may have succeeded', async () => {
    const request = withRequestTimeout(stalled as never, 20)('https://calendar.example/', { method: 'PUT' });
    await expect(creatingEvent(request)).rejects.toMatchObject({ code: 'createTimeout' });
  });

  it('keeps the caller\'s own abort reason', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled by caller');
    const pending = withRequestTimeout(stalled as never, 5_000)('https://calendar.example/', { signal: controller.signal });
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it('bounds the shared token refresh', async () => {
    const fetchImpl = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response(JSON.stringify({ access_token: 'token', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } }));
    const manager = new OAuthTokenManager({ provider: 'google', clientId: 'cid', clientSecret: 'secret', initialRefreshToken: 'refresh', fetchImpl: fetchImpl as never });
    await manager.getAccessToken();
    expect(fetchImpl.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });
});

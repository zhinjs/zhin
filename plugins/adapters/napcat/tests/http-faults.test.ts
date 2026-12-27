import { afterEach, expect, it, vi } from 'vitest';
import { callNapCatHttpAction, resolveNapCatConfig } from '../src/protocol.js';
import { NapcatClient } from '../src/client.js';
import { connectionFailures } from '../../test-utils/connection-failure.js';
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
it.each([401, 429, 500])('propagates HTTP %i without resending', async (status) => {
  const fetch = vi.fn(async () => ({ status, text: async () => 'rejected' }));
  vi.stubGlobal('fetch', fetch);
  await expect(callNapCatHttpAction({ http_url: 'http://localhost:3000' }, 'send_private_msg')).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});
it('bounds requests with a deadline signal and does not retry after a transport failure', async () => {
  let captured: AbortSignal | undefined;
  const fetch = vi.fn(async (_url: unknown, options: { signal: AbortSignal }) => {
    captured = options.signal;
    throw new Error('connection reset');
  });
  vi.stubGlobal('fetch', fetch);
  await expect(callNapCatHttpAction({ http_url: 'http://localhost:3000' }, 'send_private_msg')).rejects.toThrow('connection reset');
  expect(captured).toBeInstanceOf(AbortSignal);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(connectionFailures)('reports a $name connection by what is known about the action', async ({ fail, outcome }) => {
  const config = resolveNapCatConfig({ connection: 'http', id: 'http', http_url: 'http://127.0.0.1:1', post_path: '/synthetic' });
  const client = new NapcatClient({ config });
  const fetch = vi.fn(fail); vi.stubGlobal('fetch', fetch);
  await expect(client.callApi('send_private_msg')).rejects.toMatchObject(outcome);
  expect(fetch).toHaveBeenCalledOnce();
});

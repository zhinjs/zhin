import { createServer, type ServerResponse } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { callApi } from '../src/protocol.js';
import { refusedOrigin } from '../../test-utils/connection-failure.js';

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ['headers', { action: 'get_login_info' }, 30_000],
  ['body', { action: 'get_login_info' }, 30_000],
  ['headers', { action: 'send_group_message' }, 120_000],
] as const)('stops waiting for a server that never finishes the response %s (%o)', async (stage, request, limit) => {
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => nativeTimeout(100));
  const server = createServer((_request, response: ServerResponse) => {
    if (stage === 'body') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.write('{'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not listen');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    // The platform may have acted on the request, so the outcome stays unknown.
    await expect(callApi({ baseUrl, access_token: 'synthetic', ...request })).rejects.toMatchObject({ code: 'delivery_unconfirmed', disposition: 'unknown' });
    expect(timeout).toHaveBeenCalledWith(limit);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('confirms a request to a server that refuses the connection as not sent', async () => {
  const baseUrl = await refusedOrigin();
  await expect(callApi({ baseUrl, access_token: 'synthetic', action: 'send_group_message' })).rejects.toMatchObject({ code: 'endpoint_disconnected', disposition: 'not_sent' });
});

it('keeps the outcome unknown when the server drops the connection after reading the request', async () => {
  const server = createServer(request => { request.socket.destroy(); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    await expect(callApi({ baseUrl, access_token: 'synthetic', action: 'send_group_message' })).rejects.toMatchObject({ disposition: 'unknown' });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

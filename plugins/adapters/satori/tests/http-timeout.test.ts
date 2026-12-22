import { createServer, type ServerResponse } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { callSatoriApi } from '../src/protocol.js';

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ['headers', { resource: 'login', method: 'get' }, 30_000],
  ['body', { resource: 'login', method: 'get' }, 30_000],
  ['headers', { resource: 'message', method: 'create' }, 120_000],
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
    await expect(callSatoriApi({ baseUrl, platform: 'synthetic', userId: 'bot', ...request })).rejects.toMatchObject({ code: 'delivery_unconfirmed', disposition: 'unknown' });
    expect(timeout).toHaveBeenCalledWith(limit);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

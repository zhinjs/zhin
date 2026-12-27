import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { classifyProviderError } from '@zhin.js/ai';
import type { ProviderAccount, ProviderDefinition, ProviderService } from '@zhin.js/ai/provider';
import { createProviderNetwork, matchesProviderTarget } from '@zhin.js/agent/runtime';
const account: ProviderAccount = { id: 'a', rootId: 'r', ownerId: 'host', revision: 1, serviceId: 's', incarnation: 'first', authentication: { method: 'api-key' } };
const service: ProviderService = { id: 's', rootId: 'r', ownerId: 'host', revision: 1, driver: { id: 'fixture', owner: 'root', contractVersion: '1' }, options: {}, models: {} };
const definition: ProviderDefinition<unknown, unknown> = { id: 'fixture', contractVersion: '1', serviceSchema: { parse: value => value }, authentication: { methods: ['api-key'] },
  targets: () => ({ authentication: [], inference: ['https://provider.test/v1'] }), models: () => ({}), createExecution: () => ({}) };

it('matches normalized origins and whole path boundaries, never host substrings or credential-bearing descriptors', () => {
  expect(matchesProviderTarget(new URL('https://provider.test/v1/messages'), ['https://provider.test/v1'])).toBe(true);
  for (const url of ['https://provider.test.evil/v1', 'https://provider.test/v11', 'https://secret@provider.test/v1', 'http://provider.test/v1']) {
    expect(matchesProviderTarget(new URL(url), ['https://provider.test/v1'])).toBe(false);
  }
  expect(matchesProviderTarget(new URL('https://provider.test/v1'), ['https://provider.test/v1?api_key=private'])).toBe(false);
});

it('enforces target boundaries at each redirect and preserves a 307 POST without adding requests', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: '/v1/final' } }))
    .mockResolvedValueOnce(new Response('done'));
  const network = createProviderNetwork({ account, service, definition, hostOwnerId: 'host', purpose: 'inference', hostFetch: fetch });
  expect(await (await network('https://provider.test/v1/start', { method: 'POST', body: 'body', headers: { authorization: 'Bearer synthetic' } })).text()).toBe('done');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]?.[1]?.method).toBe('POST');
  expect(Buffer.from(fetch.mock.calls[1]?.[1]?.body as ArrayBuffer).toString()).toBe('body');
  fetch.mockReset().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://other.test/v1' } }));
  await expect(network('https://provider.test/v1/start')).rejects.toMatchObject({ code: 'redirect-denied' });
  expect(fetch).toHaveBeenCalledOnce();
  fetch.mockReset().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/outside' } }));
  await expect(network('https://provider.test/v1/start')).rejects.toMatchObject({ code: 'redirect-denied' });
  expect(fetch).toHaveBeenCalledOnce();
});

it('uses personal egress policy for a personal Account even when it references a Host Service', async () => {
  const host = vi.fn<typeof globalThis.fetch>(), personal = vi.fn(async () => new Response('personal'));
  const factory = vi.fn(() => personal);
  const network = createProviderNetwork({ account: { ...account, ownerId: 'member' }, service, definition, hostOwnerId: 'host', purpose: 'inference', hostFetch: host, personalFetch: factory });
  expect(await (await network('https://provider.test/v1/messages')).text()).toBe('personal');
  expect(factory).toHaveBeenCalledWith('https://provider.test'); expect(host).not.toHaveBeenCalled();
  await expect(network('https://elsewhere.test/v1')).rejects.toMatchObject({ code: 'target-denied' });
  expect(personal).toHaveBeenCalledOnce();
});

it('says when a request never reached the service, without exposing the original error', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  await new Promise(resolve => server.close(resolve));
  const closed: ProviderDefinition<unknown, unknown> = { ...definition, targets: () => ({ authentication: [], inference: [base] }) };
  const network = createProviderNetwork({ account, service, definition: closed, hostOwnerId: 'host', purpose: 'inference' });
  const failure = await network(`${base}/messages`, { method: 'POST', body: 'x' }).catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: 'transport', unsent: true });
  expect((failure as Error).cause).toBeUndefined();
  expect(classifyProviderError(failure)).toEqual({ kind: 'network', retryable: true, unsent: true });
  const reset = createProviderNetwork({ account, service, definition, hostOwnerId: 'host', purpose: 'inference',
    hostFetch: async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); } });
  expect(classifyProviderError(await reset('https://provider.test/v1/x').catch((error: unknown) => error))).toEqual({ kind: 'network', retryable: true });
});

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderAccount, ProviderDefinition, ProviderService } from '@zhin.js/ai/provider';
import { createHostModelTransport, type HostModelTransport } from '../../../src/plugin-runtime/inference/host-proxy.js';
import { createProviderNetwork } from '../../../src/plugin-runtime/inference/network.js';

/** Records what reaches the proxy: `CONNECT host:port` for https targets, `POST http://…` for http ones. */
async function startProxy() {
  const seen: string[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.push(`${request.method} ${request.url} ${body}`.trim());
      if (request.url?.endsWith('/moved')) response.writeHead(302, { location: 'http://elsewhere.example.test/' }).end();
      else response.end('through proxy');
    });
  });
  server.on('connect', (request, socket) => {
    seen.push(`CONNECT ${request.url} ${request.headers['proxy-authorization'] ?? ''}`.trim());
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { seen, server, address: `127.0.0.1:${port}` };
}

describe('Host model transport', () => {
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  const transports: HostModelTransport[] = [];
  const direct = vi.fn(async () => new Response('direct'));
  const open = (environment: Record<string, string>, runtime = 'node') => {
    const transport = createHostModelTransport(environment, runtime);
    transports.push(transport);
    return transport;
  };
  beforeEach(async () => {
    proxy = await startProxy();
    direct.mockClear();
    vi.stubGlobal('fetch', direct);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await Promise.all(transports.splice(0).map((transport) => transport.close()));
    proxy.server.closeAllConnections();
    await new Promise((resolve) => proxy.server.close(resolve));
  });

  it('tunnels https targets through HTTPS_PROXY with its credentials', async () => {
    const { fetch } = open({ HTTPS_PROXY: `http://user:pass@${proxy.address}` });
    await expect(fetch('https://model.example.test/v1')).rejects.toThrow();
    expect(proxy.seen).toEqual([`CONNECT model.example.test:443 Basic ${btoa('user:pass')}`]);
    expect(direct).not.toHaveBeenCalled();
  });

  it('uses HTTP_PROXY for https targets when HTTPS_PROXY is unset, and accepts host:port', async () => {
    const { fetch } = open({ http_proxy: proxy.address });
    await expect(fetch('https://model.example.test/v1')).rejects.toThrow();
    expect(proxy.seen).toEqual(['CONNECT model.example.test:443']);
  });

  it('keeps method, body and manual redirects for http targets', async () => {
    const { fetch } = open({ HTTP_PROXY: `http://${proxy.address}` });
    const response = await fetch(new URL('http://model.example.test/v1'), {
      method: 'POST', body: new TextEncoder().encode('question').buffer, headers: new Headers({ 'x-a': 'b' }), redirect: 'manual',
    });
    expect(await response.text()).toBe('through proxy');
    const moved = await fetch('http://model.example.test/moved', { redirect: 'manual' });
    expect(moved.status).toBe(302);
    expect(moved.headers.get('location')).toBe('http://elsewhere.example.test/');
    await moved.body?.cancel();
    expect(proxy.seen).toEqual(['POST http://model.example.test/v1 question', 'GET http://model.example.test/moved']);
  });

  it('reaches local model servers directly even without NO_PROXY', async () => {
    const { fetch } = open({ HTTP_PROXY: `http://${proxy.address}`, HTTPS_PROXY: `http://${proxy.address}` });
    for (const host of ['127.0.0.1:11434', '[::1]:11434', 'localhost:11434', '192.168.1.8', 'ollama:11434', 'host.docker.internal', 'nas.local'])
      expect(await (await fetch(`http://${host}/v1`)).text()).toBe('direct');
    expect(proxy.seen).toEqual([]);
  });

  it('does not send NO_PROXY hosts to the proxy', async () => {
    const { fetch } = open({ HTTP_PROXY: `http://${proxy.address}`, NO_PROXY: 'example.test' });
    await expect(fetch('http://model.example.test/v1')).rejects.toThrow();
    expect(proxy.seen).toEqual([]);
  });

  it.each([
    ['no proxy variable', {}, 'node'],
    ['an unsupported proxy URL', { HTTPS_PROXY: 'ftp://proxy.example.test' }, 'node'],
    ['proxy credentials that do not decode', { HTTPS_PROXY: 'http://user:p%zz@proxy.example.test' }, 'node'],
    ['Bun, whose fetch reads the variables itself', { HTTPS_PROXY: 'http://proxy.example.test' }, 'bun'],
  ])('uses the runtime fetch with %s', async (_name, environment, runtime) => {
    const { fetch } = open(environment, runtime);
    expect(await (await fetch('https://model.example.test/v1')).text()).toBe('direct');
  });

  it('fails instead of connecting directly once closed', async () => {
    const transport = open({ HTTPS_PROXY: `http://${proxy.address}` });
    await transport.close();
    await transport.close();
    await expect(transport.fetch('https://model.example.test/v1')).rejects.toThrow();
    expect(direct).not.toHaveBeenCalled();
  });

  it('serves Host accounts only; personal accounts keep their pinned connection', async () => {
    const account: ProviderAccount = { id: 'a', rootId: 'r', ownerId: 'host', revision: 1, serviceId: 's', incarnation: 'first', authentication: { method: 'api-key' } };
    const service: ProviderService = { id: 's', rootId: 'r', ownerId: 'host', revision: 1, driver: { id: 'fixture', owner: 'root', contractVersion: '1' }, options: {}, models: {} };
    const definition: ProviderDefinition<unknown, unknown> = { id: 'fixture', contractVersion: '1', serviceSchema: { parse: (value) => value }, authentication: { methods: ['api-key'] },
      targets: () => ({ authentication: [], inference: ['http://model.example.test/v1'] }), models: () => ({}), createExecution: () => ({}) };
    const { fetch } = open({ HTTP_PROXY: `http://${proxy.address}` });
    const options = { service, definition, hostOwnerId: 'host', purpose: 'inference' as const, hostFetch: fetch };
    const url = 'http://model.example.test/v1/messages';
    expect(await (await createProviderNetwork({ ...options, account })(url)).text()).toBe('through proxy');
    const personal = createProviderNetwork({ ...options, account: { ...account, ownerId: 'member' }, personalFetch: () => async () => new Response('personal') });
    expect(await (await personal(url)).text()).toBe('personal');
    expect(proxy.seen).toEqual([`GET ${url}`]);
  });
});

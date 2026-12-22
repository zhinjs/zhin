/** `pinnedFetch` against a real local server; the caller decides which addresses count as checked. */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { pinnedFetch } from '../src/network/pinned-fetch.js';

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
});

async function listen(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('pinnedFetch', () => {
  it('connects to the given address while keeping the URL host, method, headers and body', async () => {
    const seen: unknown[] = [];
    const port = await listen((request, response) => {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        seen.push([request.method, request.url, request.headers.host, request.headers['x-test'], body]);
        response.writeHead(201, { 'content-type': 'text/plain' }).end('done');
      });
    });
    // `.invalid` never resolves, so only the pinned address can have been used.
    const response = await pinnedFetch(new URL(`http://hook.invalid:${port}/a?b=1`), ['127.0.0.1'], {
      method: 'POST', headers: { 'X-Test': '1', Host: 'other.invalid' }, body: '{"ping":"é"}',
    });
    expect([response.status, response.headers.get('content-type'), await response.text()]).toEqual([201, 'text/plain', 'done']);
    expect(seen).toEqual([['POST', '/a?b=1', `hook.invalid:${port}`, '1', '{"ping":"é"}']]);
  });

  it('returns redirects and empty responses without following them', async () => {
    const port = await listen((request, response) => {
      if (request.url === '/empty') response.writeHead(204).end();
      else response.writeHead(302, { location: '/empty' }).end();
    });
    const redirect = await pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.1']);
    expect([redirect.status, redirect.headers.get('location')]).toEqual([302, '/empty']);
    await redirect.body?.cancel();
    const empty = await pinnedFetch(new URL(`http://hook.invalid:${port}/empty`), ['127.0.0.1']);
    expect([empty.status, empty.body]).toEqual([204, null]);
  });

  it('tries the next checked address when a connection fails', async () => {
    const port = await listen((_request, response) => { response.end('ok'); });
    const response = await pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.2', '127.0.0.1']);
    expect(await response.text()).toBe('ok');
  });

  it('rejects with the abort reason, also while the body is streaming', async () => {
    const port = await listen((_request, response) => { response.write('partial'); });
    const early = new AbortController();
    early.abort(new Error('stopped'));
    await expect(pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.1'], { signal: early.signal })).rejects.toThrow('stopped');
    const late = new AbortController();
    const response = await pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.1'], { signal: late.signal });
    const text = response.text();
    late.abort();
    await expect(text).rejects.toThrow();
  });

  it('sends the default headers of fetch and decodes a compressed answer', async () => {
    let headers: http.IncomingHttpHeaders = {};
    const port = await listen((request, response) => {
      headers = request.headers;
      response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('decoded'));
    });
    const response = await pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.1'], { method: 'POST', body: 'x' });
    expect(await response.text()).toBe('decoded');
    expect(response.headers.has('content-encoding')).toBe(false);
    expect(headers).toMatchObject({ 'user-agent': 'zhin.js', accept: '*/*', 'content-type': 'text/plain;charset=UTF-8' });
  });

  it('rejects when the server switches protocols', async () => {
    const port = await listen((_request, response) => { response.writeHead(101, { connection: 'upgrade', upgrade: 'x' }).end(); });
    await expect(pinnedFetch(new URL(`http://hook.invalid:${port}/`), ['127.0.0.1'])).rejects.toThrow();
  });

  it('refuses to run without a checked address', async () => {
    await expect(pinnedFetch(new URL('http://hook.invalid/'), [])).rejects.toThrow('checked address');
  });
});

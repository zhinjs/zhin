import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  endpointCommand,
  refreshEndpointChallenge,
  reloginEndpoint,
} from '../src/commands/endpoint.js';
import type { HostHttpConfig } from '../src/utils/host-http.js';

const gateway = vi.hoisted(() => ({ running: false }));
vi.mock('@zhin.js/gateway/local', async (importOriginal) => ({
  ...await importOriginal<typeof import('@zhin.js/gateway/local')>(),
  probeLocalGateway: async () => (gateway.running ? { ok: true } : undefined),
  createLocalGatewayFetch: () => ((url: unknown, init?: RequestInit) => globalThis.fetch(url as string, init)),
}));

const dirs: string[] = [];
afterEach(async () => {
  gateway.running = false;
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

function host(reply: (body: any) => { status: number; body: unknown }) {
  const calls: any[] = [];
  const http: HostHttpConfig = {
    baseUrl: 'http://127.0.0.1:1/api', token: '',
    fetch: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, body });
      const answer = reply(body);
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }) as never,
  };
  return { http, calls };
}

describe('zhin endpoint relogin|refresh', () => {
  it('dispatches login.relogin and login.refresh through /console/request', async () => {
    const { http, calls } = host(() => ({ status: 200, body: { success: true, data: { accepted: true } } }));
    expect(await reloginEndpoint(http, 'icqq', '10001')).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({
      url: 'http://127.0.0.1:1/api/console/request',
      body: { type: 'login.relogin', data: { adapter: 'icqq', endpointKey: '10001' } },
    });

    expect(await refreshEndpointChallenge(http, 'icqq', '10001')).toEqual({ ok: true });
    expect(calls[1]).toMatchObject({
      url: 'http://127.0.0.1:1/api/console/request',
      body: { type: 'login.refresh', data: { adapter: 'icqq', endpointKey: '10001' } },
    });
  });

  it('returns the RPC error when relogin or refresh is refused', async () => {
    const { http } = host(() => ({ status: 400, body: { success: false, error: 'Endpoint not found: icqq/99999' } }));
    expect(await reloginEndpoint(http, 'icqq', '99999')).toEqual({ ok: false, error: 'Endpoint not found: icqq/99999' });
    expect(await refreshEndpointChallenge(http, 'icqq', '99999')).toEqual({ ok: false, error: 'Endpoint not found: icqq/99999' });
  });

  it('writes relogin and refresh confirmations to stdout via the local gateway', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-cli-endpoint-'));
    dirs.push(root);
    await writeFile(join(root, 'zhin.config.yml'), 'http:\n  port: 1\n');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { accepted: true } }), { status: 200 })));
    const stdout: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { stdout.push(String(line)); });
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    gateway.running = true;
    try {
      await endpointCommand.parseAsync(['relogin', 'icqq', '10001'], { from: 'user' });
      await endpointCommand.parseAsync(['refresh', 'icqq', '10001'], { from: 'user' });
    } finally {
      cwd.mockRestore();
      vi.unstubAllGlobals();
    }
    expect(stdout).toEqual([
      '✓ 已触发 icqq/10001 重新登录',
      '✓ 已触发 icqq/10001 刷新登录挑战',
    ]);
  });

  it('refuses when the project gateway is not running and sends nothing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-cli-endpoint-'));
    dirs.push(root);
    await writeFile(join(root, 'zhin.config.yml'), 'http:\n  port: 1\n');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      await expect(endpointCommand.parseAsync(['relogin', 'icqq', '10001'], { from: 'user' })).rejects.toThrow('exit 1');
    } finally {
      cwd.mockRestore();
      vi.unstubAllGlobals();
    }
    expect(exit).toHaveBeenCalledWith(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts --host and enforces host verification unless --allow-unverified-host is passed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-cli-endpoint-'));
    dirs.push(root);
    await writeFile(join(root, 'zhin.config.yml'), 'http:\n  port: 1\n');
    for (const sub of ['relogin', 'refresh']) {
      const command = endpointCommand.commands.find(c => c.name() === sub)!;
      expect(command.options.map(option => option.long)).toEqual(expect.arrayContaining(['--host', '--allow-unverified-host']));
    }
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(url.endsWith('/pub/health') ? { status: 'ok' } : { success: true, data: { accepted: true } }), { status: 200 });
    }));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      await expect(endpointCommand.parseAsync(['relogin', 'icqq', '10001', '--host', 'http://127.0.0.1:9'], { from: 'user' })).rejects.toThrow('exit 1');
      expect(urls).toEqual(['http://127.0.0.1:9/pub/health']);
      urls.length = 0;
      exit.mockClear();
      await endpointCommand.parseAsync(['relogin', 'icqq', '10001', '--host', 'http://127.0.0.1:9', '--allow-unverified-host'], { from: 'user' });
      expect(exit).not.toHaveBeenCalled();
      expect(urls).toEqual(['http://127.0.0.1:9/pub/health', 'http://127.0.0.1:9/api/console/request']);
    } finally {
      cwd.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

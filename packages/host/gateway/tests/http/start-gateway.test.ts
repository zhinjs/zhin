import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isLoopbackHost, jsonResponse, TokenRegistry } from '@zhin.js/host-http';
import { assertNotOpenOnNetwork, loadGatewayHttpConfig, loadGatewaySettings, OpenHostOnNetworkError, startGateway, type RunningGateway } from '../../src/http/start-gateway.js';
import { EMPTY_ROUTE_TABLE, type InstanceTransport } from '@zhin.js/host-http/bridge';

const fixture = fileURLToPath(new URL('../supervisor/fixtures/fake-instance.mjs', import.meta.url));
const gateways: RunningGateway[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function project(config: string, env = ''): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'zhin-gateway-'));
  dirs.push(dir);
  await writeFile(join(dir, 'zhin.config.yml'), config);
  if (env) await writeFile(join(dir, '.env.development'), env);
  return dir;
}

describe('loadGatewaySettings', () => {
  it('reads gateway.alerts with ${ENV} placeholders from the project .env files', async () => {
    const root = await project([
      'gateway:',
      '  alerts:',
      '    name: 客户A',
      '    channels:',
      '      - type: webhook',
      '        format: wecom',
      '        url: ${ALERT_WEBHOOK_URL}',
      '      - type: webhook',
      '        url: ${MISSING_ALERT_URL}',
      '',
    ].join('\n'), 'ALERT_WEBHOOK_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1\n');
    const settings = await loadGatewaySettings(root);
    expect(settings.alerts).toMatchObject({
      name: '客户A',
      channels: [{ type: 'webhook', format: 'wecom', url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1' }],
    });
    expect(await loadGatewaySettings(await project('gateway:\n  alerts:\n    channels: []\n'))).toEqual({});
  });

  it('reads gateway.readyTimeout in seconds and ignores invalid values', async () => {
    expect(await loadGatewaySettings(await project('gateway:\n  readyTimeout: 180\n'))).toEqual({ readyTimeoutMs: 180_000 });
    expect(await loadGatewaySettings(await project('http:\n  port: 0\n'))).toEqual({});
    // Unreadable (e.g. caught mid-write): throws, so the gateway keeps the values it has.
    await expect(loadGatewaySettings(await project('gateway: [unclosed\n'))).rejects.toThrow();
    expect(await loadGatewaySettings(await project('gateway:\n  readyTimeout: 0\n'))).toEqual({});
    expect(await loadGatewaySettings(await project('gateway:\n  readyTimeout: "90"\n'))).toEqual({});
  });

  it('reads gateway.memoryAlert in MB and ignores invalid values (#1250)', async () => {
    expect(await loadGatewaySettings(await project('gateway:\n  memoryAlert: 768\n  readyTimeout: 90\n')))
      .toEqual({ memoryAlertBytes: 768 * 1024 * 1024, readyTimeoutMs: 90_000 });
    expect(await loadGatewaySettings(await project('gateway:\n  memoryAlert: 32\n'))).toEqual({});
    expect(await loadGatewaySettings(await project('gateway:\n  memoryAlert: 1.5\n  readyTimeout: 90\n'))).toEqual({ readyTimeoutMs: 90_000 });
  });
});

describe('open Host on a network address (ADR 0049 §1)', () => {
  it('refuses to start open on a non-loopback http.host, with the HTTP_TOKEN / console init hint', () => {
    const open = new TokenRegistry();
    for (const host of ['0.0.0.0', '::', '192.168.1.5', 'bot.example.com']) {
      expect(() => assertNotOpenOnNetwork({ host }, open), host).toThrow(OpenHostOnNetworkError);
    }
    expect(() => assertNotOpenOnNetwork({ host: '0.0.0.0' }, open)).toThrow(/HTTP_TOKEN.*zhin console init/su);
    for (const host of [undefined, '127.0.0.1', 'localhost', '::1', '[::1]']) {
      expect(() => assertNotOpenOnNetwork(host === undefined ? {} : { host }, open), String(host)).not.toThrow();
    }
    // A bootstrap token (or a finished setup) closes the Host: any bind address is fine.
    expect(() => assertNotOpenOnNetwork({ host: '0.0.0.0' }, new TokenRegistry({ primaryToken: 'boot' }))).not.toThrow();
    expect(isLoopbackHost('127.10.0.1')).toBe(true);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
  });

  it('fails startGateway before listening', async () => {
    const root = await project('http:\n  host: 0.0.0.0\n  port: 0\n');
    await expect(startGateway({
      projectRoot: root,
      console: false,
      startInstance: false,
      supervisor: { spawn: { command: process.execPath, args: [fixture], cwd: root, env: process.env } },
      transport: () => ({
        ready: false,
        routes: () => EMPTY_ROUTE_TABLE,
        onRoutes: () => () => undefined,
        fetch: async () => new Response('never'),
        openWebSocket: async () => false,
      }),
    })).rejects.toBeInstanceOf(OpenHostOnNetworkError);
  });
});

describe('startGateway', () => {
  it('reads http.* (with .env placeholders and extra listeners) from the project config', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: ${GW_PORT}\n  base: /console-api\n  listeners:\n    - host: 127.0.0.1\n      port: 0\n', 'GW_PORT=0\n');
    const http = await loadGatewayHttpConfig(root);
    expect(http).toMatchObject({ host: '127.0.0.1', apiBase: '/console-api', listeners: [{ host: '127.0.0.1', port: 0 }] });
  });

  it('listens before the instance is ready and forwards once the transport is ready', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: 0\n');
    let disposed = false;
    const gateway = await startGateway({
      projectRoot: root,
      supervisor: {
        spawn: { command: process.execPath, args: [fixture], cwd: root, env: { ...process.env, FAKE_READY_DELAY_MS: '200' } },
        readyTimeoutMs: 5_000,
        shutdownBudgetMs: 300,
        killGraceMs: 300,
      },
      transport: ({ supervisor }) => {
        const transport: InstanceTransport & { dispose(): void } = {
          get ready() { return supervisor.state === 'running'; },
          routes: () => EMPTY_ROUTE_TABLE,
          onRoutes: () => () => undefined,
          fetch: async (request) => jsonResponse(200, { forwarded: new URL(request.url).pathname }),
          openWebSocket: async () => false,
          dispose: () => { disposed = true; },
        };
        return transport;
      },
    });
    gateways.push(gateway);
    const origin = gateway.http.address!.origin;
    const early = await fetch(`${origin}/webhook`);
    expect(early.status).toBe(503);
    expect(await early.json()).toMatchObject({ code: 'instance_unavailable', state: 'starting' });

    await gateway.instanceStarted;
    expect(gateway.supervisor.state).toBe('running');
    expect(await (await fetch(`${origin}/webhook`)).json()).toEqual({ forwarded: '/webhook' });

    await gateway.close();
    expect(disposed).toBe(true);
    expect(gateway.supervisor.state).toBe('stopped');
  });

  it('answers the global plugin switch itself and never forwards it to the instance', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: 0\n');
    const forwarded: string[] = [];
    const gateway = await startGateway({
      projectRoot: root,
      console: false,
      packages: false,
      startInstance: false,
      settings: false,
      supervisor: { spawn: { command: process.execPath, args: [fixture], cwd: root }, readyTimeoutMs: 1_000, shutdownBudgetMs: 100, killGraceMs: 100 },
      transport: () => ({
        ready: true,
        routes: () => ({ revision: 1, apiBase: '/api', http: [{ method: 'ALL', pattern: '/*' }], ws: [] }),
        onRoutes: () => () => undefined,
        fetch: async (request) => { forwarded.push(await request.text()); return jsonResponse(200, { success: true, from: 'instance' }); },
        openWebSocket: async () => false,
      }),
    });
    gateways.push(gateway);
    const post = async (body: unknown) => (await fetch(`${gateway.http.address!.origin}/api/console/request`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })).json();
    expect(await post({ type: 'feature.set-enabled', data: { plugin: 'rss', level: 'global', enabled: false } }))
      .toMatchObject({ success: false, code: 'unavailable' });
    expect(await post({ type: 'plugin:set-enabled', instanceKey: 'rss', enabled: false })).toMatchObject({ success: false, code: 'unavailable' });
    expect(forwarded).toEqual([]);
    expect(await post({ type: 'feature.set-enabled', data: { plugin: 'rss', level: 'adapter', key: 'qq', enabled: false } }))
      .toEqual({ success: true, from: 'instance' });
    expect(forwarded).toHaveLength(1);
  });

  it('keeps the gateway up when the instance fails to start', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: 0\n');
    const gateway = await startGateway({
      projectRoot: root,
      supervisor: {
        spawn: { command: process.execPath, args: [fixture], cwd: root, env: { ...process.env, FAKE_NO_READY: '1' } },
        readyTimeoutMs: 200,
        shutdownBudgetMs: 100,
        killGraceMs: 100,
        restart: { onCrash: false },
      },
      transport: ({ supervisor }) => ({
        get ready() { return supervisor.state === 'running'; },
        routes: () => EMPTY_ROUTE_TABLE,
        onRoutes: () => () => undefined,
        fetch: async () => new Response('never'),
        openWebSocket: async () => false,
      }),
    });
    gateways.push(gateway);
    await gateway.instanceStarted;
    const health = await fetch(`${gateway.http.address!.origin}/pub/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ instance: { ready: false } });
  });

  it('re-reads gateway.readyTimeout before every instance start and restart', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: 0\n');
    let configured: number | undefined = 7_000;
    const gateway = await startGateway({
      projectRoot: root,
      console: false,
      settings: async () => (configured === undefined ? {} : { readyTimeoutMs: configured }),
      supervisor: {
        spawn: { command: process.execPath, args: [fixture], cwd: root, env: process.env },
        readyTimeoutMs: 5_000,
        shutdownBudgetMs: 300,
        killGraceMs: 300,
      },
      transport: ({ supervisor }) => ({
        get ready() { return supervisor.state === 'running'; },
        routes: () => EMPTY_ROUTE_TABLE,
        onRoutes: () => () => undefined,
        fetch: async () => new Response('x'),
        openWebSocket: async () => false,
      }),
    });
    gateways.push(gateway);
    await gateway.instanceStarted;
    expect(gateway.supervisor.readyTimeoutMs).toBe(7_000);
    configured = 9_000;
    await gateway.rpc({ type: 'gateway.instance.restart' }, 'local');
    expect(gateway.supervisor.readyTimeoutMs).toBe(9_000);
    // Removing the setting goes back to the supervisor's own value.
    configured = undefined;
    await gateway.rpc({ type: 'gateway.instance.stop' }, 'local');
    await gateway.rpc({ type: 'gateway.instance.start' }, 'local');
    expect(gateway.supervisor.readyTimeoutMs).toBe(5_000);
  }, 30_000);

  it('applies only the latest of overlapping settings refreshes', async () => {
    const root = await project('http:\n  host: 127.0.0.1\n  port: 0\n');
    let reads = 0;
    let slowRead: Promise<unknown> | undefined;
    const gateway = await startGateway({
      projectRoot: root,
      console: false,
      settings: async () => {
        reads += 1;
        if (reads === 2) {
          // An older read that finishes after the newer one.
          slowRead = new Promise(resolve => setTimeout(resolve, 300));
          await slowRead;
          return { readyTimeoutMs: 7_000, memoryAlertBytes: 100 * 1024 * 1024 };
        }
        return reads === 1 ? { readyTimeoutMs: 6_000 } : { readyTimeoutMs: 9_000, memoryAlertBytes: 900 * 1024 * 1024 };
      },
      supervisor: {
        spawn: { command: process.execPath, args: [fixture], cwd: root, env: process.env },
        readyTimeoutMs: 5_000,
        shutdownBudgetMs: 300,
        killGraceMs: 300,
      },
      transport: ({ supervisor }) => ({
        get ready() { return supervisor.state === 'running'; },
        routes: () => EMPTY_ROUTE_TABLE,
        onRoutes: () => () => undefined,
        fetch: async () => new Response('x'),
        openWebSocket: async () => false,
      }),
    });
    gateways.push(gateway);
    await gateway.instanceStarted;
    expect(gateway.supervisor.readyTimeoutMs).toBe(6_000);
    gateway.supervisor.emit('restart-request', {} as never); // starts the slow read
    await gateway.rpc({ type: 'gateway.instance.restart' }, 'local'); // the newer, fast read
    await slowRead;
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(gateway.supervisor.readyTimeoutMs).toBe(9_000);
  }, 30_000);
});

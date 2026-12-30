import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rootPluginId, type PluginConsoleRpcCall, type TokenId } from 'zhin.js';
import { projectLocaleToken } from 'zhin.js/i18n';
import { LoginAssist } from '@zhin.js/core';
import { loginAssistToken } from '@zhin.js/core/runtime';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';

vi.mock('@icqqjs/icqq', async () => import('./_icqq-mock.js'));

import defineIcqqAdapter from '../adapters/icqq/index.js';
import { createIcqqConsoleRpc } from '../src/console.js';
import { icqqConsoleSpec } from '../src/console-spec.js';
import {
  createPinnedQsignRequest,
  isBlockedIpAddress,
  probeQsignEndpoint,
  validateSafeQsignUrl,
} from '../src/qsign-diagnostics.js';
import { clearIcqqSessionCacheFiles, isIcqqSessionCacheFile } from '../src/session-cache.js';
import {
  apiFetch,
  buildCaptchaHelperUrl,
  consoleRpc,
  DEFAULT_CAPTCHA_HELPER_URL,
  extractSliderTicket,
  formatDurationMs,
  LOGIN_CAPTCHA_MESSAGE_TYPE,
  parseCaptchaHelperMessage,
  pluginRpc,
  PluginRpcError,
  resolveCaptchaHelperUrl,
} from '../pages/index/rpc.js';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import {
  accountCardBadge,
  deriveMergedAccounts,
  meta as icqqPageMeta,
  resolveStandbyQrStatus,
  sortAccountsForRail,
} from '../pages/index/index.js';
import { Client as MockIcqqClient } from './_icqq-mock.js';

const cleanupHarnesses: Awaited<ReturnType<typeof createAdapterHarness>>[] = [];
const cleanupAssists: LoginAssist[] = [];
const cleanupDirs: string[] = [];
const cleanupClosers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of cleanupClosers.splice(0)) {
    await close();
  }
  for (const harness of cleanupHarnesses.splice(0)) {
    await harness.stop();
  }
  for (const assist of cleanupAssists.splice(0)) {
    assist.dispose();
  }
  for (const dir of cleanupDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function createIcqqConsoleHarness(options: {
  readonly id?: string;
  readonly signApiAddr?: string;
  readonly dataDir?: string;
  readonly password?: string;
  readonly platform?: number;
  readonly ver?: string;
  readonly qqnt?: boolean;
  readonly ntLogin?: boolean;
  readonly logLevel?: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'off';
  readonly commandPrefix?: string;
  readonly autoReconnect?: boolean;
} = {}) {
  const repository = new MemoryDesiredRepository();
  const assist = new LoginAssist(null, { defaultTimeoutMs: 60_000, verifyTimeoutMs: 0 });
  cleanupAssists.push(assist);
  const resources = new Map<TokenId, unknown>([
    [loginAssistToken.id, assist],
    [projectLocaleToken.id, 'zh-CN'],
  ]);
  const endpointConfig: Record<string, unknown> = {
    id: options.id ?? '10001',
    platform: options.platform ?? 5,
    ver: options.ver ?? '9.1.70',
    qqnt: options.qqnt ?? true,
    ntLogin: options.ntLogin ?? false,
    autoReconnect: options.autoReconnect ?? false,
    logLevel: options.logLevel ?? 'warn',
    ...(options.password ? { password: options.password } : {}),
    ...(options.signApiAddr ? { signApiAddr: options.signApiAddr } : {}),
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.commandPrefix ? { commandPrefix: options.commandPrefix } : {}),
  };
  const harness = await createAdapterHarness(
    defineIcqqAdapter,
    endpointConfig as never,
    { name: 'icqq', repository, resources },
  );
  cleanupHarnesses.push(harness);
  await harness.start();
  const added = await harness.adapter.add(
    harness.adapter.revision,
    { endpointId: String(endpointConfig.id), config: endpointConfig },
    { waitForExecution: true },
  );
  const instanceId = added.endpoints[0]!.instanceId;
  await harness.adapter.start(instanceId, harness.adapter.revision, { waitForExecution: false });
  harness.open();
  await vi.waitFor(() => {
    expect(harness.endpoint).toBeDefined();
  });
  const call: PluginConsoleRpcCall = {
    signal: new AbortController().signal,
    runtime: {
      owner: rootPluginId(),
      generation: 1,
      operator: true,
      project: () => harness.index.forOwner(rootPluginId()),
    },
  };
  return { harness, repository, assist, call, endpointConfig };
}

describe('ICQQ Console Workbench RPC surface', () => {
  it('preserves standard createAdapterConsoleRpc methods, logLevel, commandPrefix, and secret redaction', async () => {
    const { harness, repository, call } = await createIcqqConsoleHarness({
      id: '10001',
      password: 'super-secret-password',
      signApiAddr: 'https://qsign.example.com/sign?key=secret-key-999',
      commandPrefix: '#',
      logLevel: 'info',
    });
    const rpc = createIcqqConsoleRpc(() => ({}));

    for (const methodName of [
      'status',
      'endpoint-drift',
      'endpoint-add',
      'endpoint-update',
      'endpoint-start',
      'endpoint-stop',
      'endpoint-remove',
      'endpoint-replace',
      'endpoint-import',
      'endpoint-writeback',
      'ops-overview',
      'assets-overview',
      'qsign-check',
      'reset-relogin',
      'clear-session-cache',
    ]) {
      expect(rpc.methods.has(methodName), `expected RPC method ${methodName}`).toBe(true);
    }

    expect(rpc.methods.get('ops-overview')?.readOnly).toBe(true);
    expect(rpc.methods.get('ops-overview')?.requiredPermissions).toEqual(['icqq:read']);
    expect(rpc.methods.get('assets-overview')?.readOnly).toBe(true);
    expect(rpc.methods.get('assets-overview')?.requiredPermissions).toEqual(['icqq:read']);
    expect(rpc.methods.get('qsign-check')?.requiredPermissions).toEqual(['icqq:read']);
    expect(rpc.methods.get('reset-relogin')?.requiredPermissions).toEqual(['icqq:write']);
    expect(rpc.methods.get('clear-session-cache')?.requiredPermissions).toEqual(['icqq:write']);
    expect(icqqConsoleSpec.fields.some((f) => f.key === 'logLevel')).toBe(true);

    const status = await rpc.methods.get('status')!.handler({}, call) as Record<string, unknown>;
    expect(status).toMatchObject({
      adapterKey: 'icqq',
      canAdd: true,
      canRemove: true,
      extra: {
        totalAccounts: 1,
        qsignConfiguredCount: 1,
      },
    });
    const serializedStatus = JSON.stringify(status);
    expect(serializedStatus).not.toContain('super-secret-password');
    expect(serializedStatus).not.toContain('secret-key-999');

    const updateRes = await rpc.methods.get('endpoint-update')!.handler({
      expectedGeneration: 1,
      expectedRevision: harness.adapter.revision,
      id: '10001',
      values: {
        platform: 2,
        ver: '9.3.50',
        qqnt: true,
        ntLogin: true,
        autoReconnect: true,
        autoServer: true,
        commandPrefix: '$',
        logLevel: 'debug',
      },
    }, call) as Record<string, unknown>;
    expect(updateRes).toMatchObject({ saved: true });
    const persisted = repository.snapshot?.endpoints.find((entry) => entry.endpointId === '10001');
    expect(persisted?.config).toMatchObject({
      platform: 2,
      ver: '9.3.50',
      qqnt: true,
      ntLogin: true,
      autoReconnect: true,
      autoServer: true,
      commandPrefix: '$',
      logLevel: 'debug',
    });
  });

  it('qsign-check enforces strict SSRF protection, timeout safety, and secret-free output', async () => {
    const blockedUrls = [
      'http://127.0.0.1:8080/sign',
      'http://localhost:8080/sign',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5:8080/sign',
      'http://172.16.0.10/sign',
      'http://192.168.1.20/sign',
      'http://[::1]:8080/sign',
      'http://[::ffff:127.0.0.1]:8080/sign',
      'file:///etc/passwd',
      'https://user:pass@qsign.example.com/sign',
    ];

    const probeFetch = vi.fn();
    const publicDns = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }] as const);

    for (const url of blockedUrls) {
      const check = await probeQsignEndpoint(url, { fetch: probeFetch, lookup: publicDns });
      expect(check.ok).toBe(false);
      expect(check.reachable).toBe(false);
      expect(check.blocked).toBe(true);
    }
    expect(probeFetch).not.toHaveBeenCalled();

    // DNS rebinding to loopback IP must be blocked before calling fetch
    const rebindDns = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }] as const);
    const rebindRes = await probeQsignEndpoint('https://evil-rebind.example/sign', {
      fetch: probeFetch,
      lookup: rebindDns,
    });
    expect(rebindRes.blocked).toBe(true);
    expect(probeFetch).not.toHaveBeenCalled();

    // Unsafe redirect to AWS metadata endpoint must be blocked
    const redirectFetch = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data' },
    }));
    const redirectRes = await probeQsignEndpoint('https://qsign.example.com/sign', {
      fetch: redirectFetch,
      lookup: publicDns,
    });
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.blocked).toBe(true);

    // Timeout enforcement cleanly aborts without leaking timers
    const timeoutFetch = vi.fn((_input: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    const timedOutRes = await probeQsignEndpoint('https://slow-qsign.example.com/sign', {
      fetch: timeoutFetch,
      lookup: publicDns,
      timeoutMs: 200,
    });
    expect(timedOutRes.ok).toBe(false);
    expect(timedOutRes.timedOut).toBe(true);

    // Valid public QSign check masks query secret and summarizes protocol details
    const okFetch = vi.fn(async () => new Response('{"code":0}', { status: 200 }));
    const { call } = await createIcqqConsoleHarness({
      id: '10002',
      platform: 5,
      ver: '9.1.70',
      qqnt: true,
      ntLogin: true,
      signApiAddr: 'https://qsign.example.com/sign?key=top-secret-token',
    });
    const rpc = createIcqqConsoleRpc(() => ({}), {
      probeFetch: okFetch,
      dnsLookup: publicDns,
    });
    const result = await rpc.methods.get('qsign-check')!.handler({}, call) as Record<string, unknown>;
    expect(result).toMatchObject({
      ok: true,
      targetCount: 1,
      reachableCount: 1,
      reachable: true,
      statusCode: 200,
      urlDisplay: 'https://qsign.example.com/sign',
      results: [
        {
          endpointId: '10002',
          configured: true,
          reachable: true,
          statusCode: 200,
          urlDisplay: 'https://qsign.example.com/sign',
          protocol: {
            platform: 5,
            platformLabel: 'iPad 平板',
            ver: '9.1.70',
            qqnt: true,
            ntLogin: true,
          },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('top-secret-token');

    const safeCheck = await validateSafeQsignUrl('https://qsign.example.com/sign?key=secret', publicDns);
    expect(safeCheck.ok).toBe(true);
    if (safeCheck.ok) {
      expect(safeCheck.urlDisplay).toBe('https://qsign.example.com/sign');
      expect(safeCheck.addresses).toEqual([{ address: '93.184.216.34', family: 4 }]);
    }

    // Shared global-unicast IPv6 allow-list blocks NAT64, IPv4-compatible ::/96, 6to4, site-local, Teredo, Azure WireServer, etc.
    for (const blockedIp of [
      '64:ff9b::127.0.0.1',
      '64:ff9b:1::10.0.0.1',
      '::127.0.0.1',
      '2002:7f00:1::1',
      'fec0::1',
      '2001::1',
      '100::1',
      '168.63.129.16',
      '192.88.99.1',
      '::ffff:7f00:1',
    ]) {
      expect(isBlockedIpAddress(blockedIp), `expected ${blockedIp} to be blocked`).toBe(true);
    }
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);
    expect(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('qsign-check bounds slow DNS lookups inside timeoutMs and pins validated IP with Host/SNI', async () => {
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    cleanupClosers.push(async () => {
      if (slowTimer) clearTimeout(slowTimer);
    });
    const slowDns = vi.fn(() => new Promise<readonly { address: string; family: number }[]>((resolve) => {
      slowTimer = setTimeout(() => resolve([{ address: '93.184.216.34', family: 4 }]), 60_000);
    }));
    const probeFetch = vi.fn();
    const started = Date.now();
    const dnsTimedOut = await probeQsignEndpoint('https://slow-dns.example/sign', {
      lookup: slowDns,
      fetch: probeFetch,
      timeoutMs: 200,
    });
    expect(dnsTimedOut.ok).toBe(false);
    expect(dnsTimedOut.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(probeFetch).not.toHaveBeenCalled();

    // Redirect target DNS lookup must also obey controller timeout
    const publicDns = vi.fn(async (host: string) => {
      if (host === 'hop1.example') return [{ address: '93.184.216.34', family: 4 }] as const;
      return new Promise<readonly { address: string; family: number }[]>((resolve) => {
        slowTimer = setTimeout(() => resolve([{ address: '93.184.216.34', family: 4 }]), 60_000);
      });
    });
    const redirectFetch = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'https://slow-hop2.example/sign' },
    }));
    const redirectTimeout = await probeQsignEndpoint('https://hop1.example/sign', {
      lookup: publicDns,
      fetch: redirectFetch,
      timeoutMs: 250,
    });
    expect(redirectTimeout.ok).toBe(false);
    expect(redirectTimeout.timedOut).toBe(true);

    // Pinned request connects directly to the checked IP, preserving Host header & TLS SNI without re-resolving DNS
    const cert = fs.readFileSync(path.resolve(import.meta.dirname, '../../../../packages/im/kernel/tests/fixtures/media-test-cert.pem'));
    const key = fs.readFileSync(path.resolve(import.meta.dirname, '../../../../packages/im/kernel/tests/fixtures/media-test-key.pem'));
    const seen: { host?: string; servername?: string; path?: string }[] = [];
    const tlsServer = https.createServer({ cert, key }, (req, res) => {
      seen.push({
        host: req.headers.host,
        servername: (req.socket as TLSSocket).servername || undefined,
        path: req.url,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"code":0}');
    });
    await new Promise<void>((resolve) => tlsServer.listen(0, '127.0.0.1', resolve));
    cleanupClosers.push(() => new Promise<void>((resolve) => {
      tlsServer.closeAllConnections?.();
      tlsServer.close(() => resolve());
    }));
    const tlsPort = (tlsServer.address() as AddressInfo).port;

    const pinnedSeenAddrs: readonly { address: string; family: number }[][] = [];
    const testCaRequest = createPinnedQsignRequest({ ca: cert });
    const dnsLookupOnce = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }] as const);
    const pinnedRes = await probeQsignEndpoint(`https://media.test:${tlsPort}/sign?key=top-secret`, {
      lookup: dnsLookupOnce,
      pinnedRequest: (url, addrs, headers, signal) => {
        pinnedSeenAddrs.push(addrs);
        return testCaRequest(url, [{ address: '127.0.0.1', family: 4 }], headers, signal);
      },
    });
    expect(pinnedRes.ok).toBe(true);
    expect(pinnedRes.statusCode).toBe(200);
    expect(dnsLookupOnce).toHaveBeenCalledTimes(1);
    expect(pinnedSeenAddrs).toEqual([[{ address: '93.184.216.34', family: 4 }]]);
    expect(seen).toEqual([{
      host: `media.test:${tlsPort}`,
      servername: 'media.test',
      path: '/sign?key=top-secret',
    }]);

    // Hostname mismatch must fail TLS certificate verification against SNI
    await expect(
      testCaRequest(
        new URL(`https://wrong.example:${tlsPort}/sign`),
        [{ address: '127.0.0.1', family: 4 }],
        {},
        AbortSignal.timeout(3_000),
      ),
    ).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' });

    // Plain HTTP pinned request preserves Host header without touching DNS
    const httpSeen: { host?: string }[] = [];
    const httpServer = http.createServer((req, res) => {
      httpSeen.push({ host: req.headers.host });
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    cleanupClosers.push(() => new Promise<void>((resolve) => {
      httpServer.closeAllConnections?.();
      httpServer.close(() => resolve());
    }));
    const httpPort = (httpServer.address() as AddressInfo).port;
    const httpRes = await createPinnedQsignRequest()(
      new URL(`http://qsign.unresolvable.example:${httpPort}/ping`),
      [{ address: '127.0.0.1', family: 4 }],
      {},
      AbortSignal.timeout(3_000),
    );
    expect(httpRes.status).toBe(200);
    expect(httpSeen).toEqual([{ host: `qsign.unresolvable.example:${httpPort}` }]);
  });

  it('ops-overview records kickoff/error/online events and reset-relogin clears backoff', async () => {
    const { harness, call } = await createIcqqConsoleHarness({
      id: '10003',
      autoReconnect: true,
      platform: 2,
      ver: '9.0.90',
    });
    const rpc = createIcqqConsoleRpc(() => ({}));
    const endpoint = harness.endpoint as NonNullable<typeof harness.endpoint> & {
      emit: (event: string, ...args: unknown[]) => void;
    };
    const mockClient = endpoint as unknown as InstanceType<typeof MockIcqqClient> & {
      login: ReturnType<typeof vi.fn>;
    };

    endpoint.emit('system.offline.kickoff', { message: '账号在别处登录' });
    endpoint.emit('system.login.error', { code: 45, message: 'Device locked /data/secret/device.json' });

    const beforeReset = await rpc.methods.get('ops-overview')!.handler({}, call) as {
      summary: { totalReloginAttempts: number; offlineOrRiskCount: number };
      accounts: {
        endpointId: string;
        reloginAttempts: number;
        recentEvents: { kind: string; message: string }[];
      }[];
    };
    expect(beforeReset.summary.totalReloginAttempts).toBeGreaterThanOrEqual(1);
    expect(beforeReset.summary.offlineOrRiskCount).toBeGreaterThanOrEqual(1);
    const acc = beforeReset.accounts[0]!;
    expect(acc.endpointId).toBe('10003');
    expect(acc.recentEvents.some((e) => e.kind === 'offline.kickoff')).toBe(true);
    expect(acc.recentEvents.some((e) => e.kind === 'login.error' && !e.message.includes('/data/secret'))).toBe(true);

    const loginCallsBefore = mockClient.login.mock.calls.length;
    const resetRes = await rpc.methods.get('reset-relogin')!.handler({
      endpointId: '10003',
      expectedGeneration: 1,
      expectedRevision: harness.adapter.revision,
    }, call) as Record<string, unknown>;
    expect(resetRes).toMatchObject({
      ok: true,
      endpointId: '10003',
      reloginAttempts: 0,
    });
    expect(mockClient.login.mock.calls.length).toBeGreaterThan(loginCallsBefore);

    const afterReset = await rpc.methods.get('ops-overview')!.handler({}, call) as typeof beforeReset;
    expect(afterReset.accounts[0]!.reloginAttempts).toBe(0);
    expect(afterReset.accounts[0]!.recentEvents[0]?.kind).toBe('online');
    expect(afterReset.accounts[0]!.recentEvents.some((e) => e.kind === 'relogin.reset')).toBe(true);
  });

  it('clear-session-cache requires confirm: true, safely removes only device/token files, and restarts', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'icqq-cache-test-'));
    cleanupDirs.push(tmpRoot);
    const dataDir = path.join(tmpRoot, '10004');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'device.json'), '{}');
    fs.writeFileSync(path.join(dataDir, 'device-10004.json'), '{}');
    fs.writeFileSync(path.join(dataDir, '10004_token'), 'tok');
    fs.writeFileSync(path.join(dataDir, '10004_apad_token'), 'tok2');
    fs.writeFileSync(path.join(dataDir, '10004_apad_token_bak'), 'tok3');
    fs.writeFileSync(path.join(dataDir, 'unrelated-note.txt'), 'keep');
    const outsideTarget = path.join(tmpRoot, 'outside-secret.txt');
    fs.writeFileSync(outsideTarget, 'must-stay');
    fs.symlinkSync(outsideTarget, path.join(dataDir, '10004_link_token'));

    expect(isIcqqSessionCacheFile('device.json', '10004')).toBe(true);
    expect(isIcqqSessionCacheFile('unrelated-note.txt', '10004')).toBe(false);
    expect(() => clearIcqqSessionCacheFiles(dataDir, '../10004')).toThrow();

    const { harness, call } = await createIcqqConsoleHarness({
      id: '10004',
      dataDir,
    });
    const rpc = createIcqqConsoleRpc(() => ({}));

    await expect(
      rpc.methods.get('clear-session-cache')!.handler({ endpointId: '10004' }, call),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    const clearRes = await rpc.methods.get('clear-session-cache')!.handler({
      endpointId: '10004',
      confirm: true,
      expectedGeneration: 1,
      expectedRevision: harness.adapter.revision,
    }, call) as { ok: boolean; removedFiles: string[]; restarted: boolean };

    expect(clearRes.ok).toBe(true);
    expect(clearRes.restarted).toBe(true);
    expect(clearRes.removedFiles).toEqual([
      '10004_apad_token',
      '10004_apad_token_bak',
      '10004_token',
      'device-10004.json',
      'device.json',
    ]);
    expect(fs.existsSync(path.join(dataDir, 'unrelated-note.txt'))).toBe(true);
    expect(fs.existsSync(outsideTarget)).toBe(true);
    expect(JSON.stringify(clearRes)).not.toContain(tmpRoot);
  });

  it('enforces strict CAS expectedGeneration/expectedRevision and refuses live cache clear without writable repository', async () => {
    const { harness, call } = await createIcqqConsoleHarness({ id: '10006' });
    const rpc = createIcqqConsoleRpc(() => ({}));

    // Missing expectedGeneration / expectedRevision must be rejected
    await expect(
      rpc.methods.get('reset-relogin')!.handler({
        endpointId: '10006',
        expectedRevision: harness.adapter.revision,
      }, call),
    ).rejects.toMatchObject({ code: 'conflict' });

    await expect(
      rpc.methods.get('reset-relogin')!.handler({
        endpointId: '10006',
        expectedGeneration: 1,
      }, call),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    // expectedRevision: null must NOT match non-null adapter.revision
    await expect(
      rpc.methods.get('reset-relogin')!.handler({
        endpointId: '10006',
        expectedGeneration: 1,
        expectedRevision: null,
      }, call),
    ).rejects.toMatchObject({ code: 'conflict' });

    // Read-only adapter (no repository -> canManage: false, revision: null) with running endpoint
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'icqq-readonly-cache-'));
    cleanupDirs.push(tmpRoot);
    const dataDir = path.join(tmpRoot, '10007');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'device.json'), '{}');

    const assist = new LoginAssist(null, { defaultTimeoutMs: 60_000, verifyTimeoutMs: 0 });
    cleanupAssists.push(assist);
    const roHarness = await createAdapterHarness(
      defineIcqqAdapter,
      { id: '10007', dataDir, autoReconnect: false } as never,
      {
        name: 'icqq',
        resources: new Map<TokenId, unknown>([
          [loginAssistToken.id, assist],
          [projectLocaleToken.id, 'zh-CN'],
        ]),
      },
    );
    cleanupHarnesses.push(roHarness);
    await roHarness.start();
    roHarness.open();
    await vi.waitFor(() => {
      expect(roHarness.endpoint).toBeDefined();
    });

    const roCall: PluginConsoleRpcCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: rootPluginId(),
        generation: 1,
        operator: true,
        project: () => roHarness.index.forOwner(rootPluginId()),
      },
    };

    // Strict CAS accepts expectedRevision: null ONLY when adapter.revision === null
    await expect(
      rpc.methods.get('clear-session-cache')!.handler({
        endpointId: '10007',
        confirm: true,
        expectedGeneration: 1,
        expectedRevision: 1,
      }, roCall),
    ).rejects.toMatchObject({ code: 'conflict' });

    await expect(
      rpc.methods.get('clear-session-cache')!.handler({
        endpointId: '10007',
        confirm: true,
        expectedGeneration: 1,
        expectedRevision: null,
      }, roCall),
    ).rejects.toMatchObject({ code: 'unsupported' });

    // Cache file must still be intact because the running endpoint could not be stopped first
    expect(fs.existsSync(path.join(dataDir, 'device.json'))).toBe(true);
  });

  it('assets-overview summarizes friends, groups, bot roles, mute flags, and /scope/icqq links', async () => {
    const { harness, call } = await createIcqqConsoleHarness({ id: '10005' });
    const endpoint = harness.endpoint! as NonNullable<typeof harness.endpoint> & {
      uin: number;
      nickname: string;
      isOnline: () => boolean;
      fl: Map<number, unknown>;
      gl: Map<number, unknown>;
    };
    endpoint.uin = 10005;
    endpoint.nickname = 'AlphaBot';
    vi.spyOn(endpoint, 'isOnline').mockReturnValue(true);
    endpoint.fl.set(20001, { user_id: 20001, nickname: 'Alice' });
    endpoint.fl.set(20002, { user_id: 20002, nickname: 'Bob' });
    const futureSec = Math.floor(Date.now() / 1000) + 3600;
    endpoint.gl.set(9001, {
      group_id: 9001,
      group_name: 'Owner Group',
      member_count: 120,
      max_member_count: 500,
      owner_id: 10005,
      admin_flag: true,
      shutup_time_whole: 0,
      shutup_time_me: 0,
    });
    endpoint.gl.set(9002, {
      group_id: 9002,
      group_name: 'Admin Group',
      member_count: 45,
      max_member_count: 200,
      owner_id: 88888,
      admin_flag: true,
      shutup_time_whole: futureSec,
      shutup_time_me: 0,
    });
    endpoint.gl.set(9003, {
      group_id: 9003,
      group_name: 'Member Group',
      member_count: 18,
      max_member_count: 100,
      owner_id: 77777,
      admin_flag: false,
      shutup_time_whole: 0,
      shutup_time_me: futureSec,
    });

    const rpc = createIcqqConsoleRpc(() => ({}));
    const overview = await rpc.methods.get('assets-overview')!.handler({}, call) as {
      totalAccounts: number;
      onlineAccounts: number;
      totalFriends: number;
      totalGroups: number;
      accounts: {
        endpointId: string;
        online: boolean;
        scopeUrl: string;
        chatUrl: string;
        approvalUrl: string;
        groups: {
          groupId: string;
          groupName: string;
          role: string;
          wholeMute: boolean;
          meMuted: boolean;
          chatUrl: string;
          manageUrl: string;
        }[];
      }[];
    };

    expect(overview).toMatchObject({
      totalAccounts: 1,
      onlineAccounts: 1,
      totalFriends: 2,
      totalGroups: 3,
    });
    const acc = overview.accounts[0]!;
    expect(acc.scopeUrl).toBe('/scope/icqq/10005');
    expect(acc.chatUrl).toBe('/scope/icqq/10005?tab=chat');
    expect(acc.approvalUrl).toBe('/scope/icqq/10005?tab=chat&inbox=requests');
    expect(acc.groups).toEqual([
      expect.objectContaining({
        groupId: '9001',
        groupName: 'Owner Group',
        role: 'owner',
        wholeMute: false,
        meMuted: false,
        chatUrl: '/scope/icqq/10005/group:9001?tab=chat',
        manageUrl: '/scope/icqq/10005/group:9001',
      }),
      expect.objectContaining({
        groupId: '9002',
        groupName: 'Admin Group',
        role: 'admin',
        wholeMute: true,
        meMuted: false,
      }),
      expect.objectContaining({
        groupId: '9003',
        groupName: 'Member Group',
        role: 'member',
        wholeMute: false,
        meMuted: true,
      }),
    ]);
  });
});

describe('ICQQ bespoke Console page contract & helpers', () => {
  it('extracts slider tickets, builds ADR 0058 captcha helper URLs, and handles RPC errors/401 safely', async () => {
    expect(extractSliderTicket('  t03abc123  ')).toBe('t03abc123');
    expect(extractSliderTicket('{"ticket":"t03json456","randstr":"@xyz"}')).toBe('t03json456');
    expect(extractSliderTicket('{"data":{"ticket":"t03nested789"}}')).toBe('t03nested789');
    expect(extractSliderTicket('https://captcha.example/done?foo=1&ticket=t03url%2Bencoded#frag')).toBe('t03url+encoded');

    const helperUrl = resolveCaptchaHelperUrl({
      query: '?aid=123&sid=abc',
      nonce: 'nonce-12345',
      origin: 'https://console.example',
    });
    const parsedHelper = new URL(helperUrl);
    expect(`${parsedHelper.origin}${parsedHelper.pathname}`).toBe(DEFAULT_CAPTCHA_HELPER_URL);
    expect(parsedHelper.search).toBe('');
    const decodedHash = JSON.parse(Buffer.from(parsedHelper.hash.slice(1), 'base64url').toString('utf8')) as {
      q: string;
      n: string;
      o: string;
    };
    expect(decodedHash).toEqual({
      q: 'aid=123&sid=abc',
      n: 'nonce-12345',
      o: 'https://console.example',
    });
    expect(() =>
      buildCaptchaHelperUrl({
        helperUrl: 'http://evil.example/helper.html',
        query: 'aid=1',
        nonce: 'nonce-12345',
        origin: 'https://console.example',
      }),
    ).toThrow(/https/u);

    expect(
      parseCaptchaHelperMessage(
        {
          origin: 'https://zhin.js.org',
          data: { type: LOGIN_CAPTCHA_MESSAGE_TYPE, nonce: 'nonce-12345', ticket: 't03abc', randstr: '@xyz' },
        },
        { helperOrigin: 'https://zhin.js.org', nonce: 'nonce-12345' },
      ),
    ).toEqual({ ticket: 't03abc', randstr: '@xyz' });
    expect(
      parseCaptchaHelperMessage(
        {
          origin: 'https://evil.example',
          data: { type: LOGIN_CAPTCHA_MESSAGE_TYPE, nonce: 'nonce-12345', ticket: 't03abc', randstr: '@xyz' },
        },
        { helperOrigin: 'https://zhin.js.org', nonce: 'nonce-12345' },
      ),
    ).toBeNull();

    expect(formatDurationMs(3_665_000)).toBe('1小时 1分');

    // Non-JSON RPC error responses must throw PluginRpcError with status rather than bare SyntaxError
    const store = new Map<string, string>([['zhin_api_token', 'stale-token']]);
    const dispatched: string[] = [];
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    vi.stubGlobal('window', {
      location: { origin: 'https://console.example' },
      __ZHIN_API_TOKEN: 'stale-token',
      dispatchEvent: (ev: Event) => {
        dispatched.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>502 Bad Gateway</html>', { status: 502 })));
    await expect(consoleRpc('endpoint.list')).rejects.toMatchObject({
      name: 'PluginRpcError',
      status: 502,
      code: 'failed',
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401 })));
    await expect(pluginRpc('root/icqq', 'status')).rejects.toBeInstanceOf(PluginRpcError);
    expect(store.has('zhin_api_token')).toBe(false);
    expect((globalThis.window as { __ZHIN_API_TOKEN?: string }).__ZHIN_API_TOKEN).toBeUndefined();
    expect(dispatched).toContain('zhin:auth-required');

    // Stale 401 after token replacement must not clear the newer credential
    store.set('zhin_api_token', 'first-token');
    let resolveDelayed!: (res: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveDelayed = resolve; })));
    const pending = apiFetch('/api/console/request');
    store.set('zhin_api_token', 'newer-token');
    resolveDelayed(new Response('Unauthorized', { status: 401 }));
    await pending;
    expect(store.get('zhin_api_token')).toBe('newer-token');
  });

  it('uses @zhin.js/ui primitives without native HTML controls or missing .js relative imports', () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = fs.readdirSync(pageDir).filter((f) => /\.(?:ts|tsx)$/u.test(f));
    expect(files).toContain('index.tsx');
    expect(files).not.toContain('index.ts');

    const indexSource = fs.readFileSync(path.join(pageDir, 'index.tsx'), 'utf8');
    expect(indexSource).toContain("requiredPermissions: ['icqq:read']");
    expect(indexSource).toContain('export const meta = definePage');
    expect(indexSource).toContain('formValuesFromConfigured(\n  id: string,\n  configured: IcqqConfiguredEndpoint');

    const loginWorkbenchSource = fs.readFileSync(path.join(pageDir, 'LoginChallengeWorkbench.tsx'), 'utf8');
    expect(loginWorkbenchSource).not.toContain('zhin-captcha-ticket');
    expect(loginWorkbenchSource).toContain('LOGIN_CAPTCHA_MESSAGE_TYPE');
    expect(loginWorkbenchSource).toContain('useMemo');

    const typesSource = fs.readFileSync(path.join(pageDir, 'types.ts'), 'utf8');
    expect(typesSource).toContain("from '@zhin.js/console'");
    expect(typesSource).toContain("from '../../src/ops-types.js'");

    const iconsSource = fs.readFileSync(path.join(pageDir, 'icons.tsx'), 'utf8');
    expect(iconsSource).toContain('strokeWidth={strokeWidth}');

    const forbiddenNative = /<(?:button|input|select|textarea|table|dialog)\b/u;
    const offScaleSpacing = /\b(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y)-0\.5\b/u;
    const relativeImport = /from\s+['"](\.[^'"]+)['"]/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(forbiddenNative.test(content), `${file} contains a forbidden native HTML control`).toBe(false);
      expect(offScaleSpacing.test(content), `${file} contains forbidden 0.5 spacing`).toBe(false);
      for (const match of content.matchAll(relativeImport)) {
        if (/^\.\/locales\/[\w-]+\.json$/u.test(match[1]!)) continue;
        expect(match[1]!.endsWith('.js'), `${file} relative import "${match[1]}" must use .js`).toBe(true);
      }
    }
  });

  it('implements the flagship QR/Challenge Master-Detail workbench architecture and passes static UI rules 1-6', () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const indexSource = fs.readFileSync(path.join(pageDir, 'index.tsx'), 'utf8');
    const formSource = fs.readFileSync(path.join(pageDir, 'AccountFormDialog.tsx'), 'utf8');
    const loginSource = fs.readFileSync(path.join(pageDir, 'LoginChallengeWorkbench.tsx'), 'utf8');
    const stylesSource = fs.readFileSync(path.join(pageDir, 'styles.ts'), 'utf8');

    // Unified AdapterWorkbenchShell + AdapterAccountCard primitives are wired (no bloated hero/pipeline)
    expect(indexSource).toContain('AdapterWorkbenchShell');
    expect(indexSource).toContain('AdapterAccountCard');
    expect(indexSource).toContain('AdapterEmptyGuide');
    expect(indexSource).not.toContain('WorkbenchHero');
    expect(indexSource).not.toContain('PipelineFlow');
    expect(indexSource).not.toContain('MasterDetailWorkbench');
    expect(loginSource).toContain('QrStageCard');
    expect(formSource).toContain('WorkbenchDrawer');
    expect(formSource).toContain('size="wide"');
    expect(formSource).toContain('<Alert variant="destructive">');
    expect(indexSource).toContain('ConfirmDialog');

    // Preserved operational capabilities: writeback, import, /scope/icqq/ entry, assets & qsign tabs
    expect(indexSource).toContain("'endpoint-writeback'");
    expect(indexSource).toContain("'endpoint-import'");
    expect(indexSource).toContain('/scope/icqq/');
    expect(indexSource).toContain('资产与群组');
    expect(indexSource).toContain('协议与 QSign 诊断');
    expect(indexSource).not.toContain('StatGrid');

    // Metadata contract: requiredPermissions, no section, keywords exclude title
    expect(icqqPageMeta.requiredPermissions).toEqual(['icqq:read']);
    expect((icqqPageMeta as { section?: unknown }).section).toBeUndefined();
    expect(icqqPageMeta.keywords?.['zh-CN']).not.toContain(icqqPageMeta.title);
    expect(icqqPageMeta.keywords?.en).not.toContain('icqq');

    // Static page UI rules 1-6 must pass cleanly with zero findings/exemptions
    const report = checkPluginPageUi(path.resolve(import.meta.dirname, '..'));
    expect(report.findings).toEqual([]);
    expect(report.directiveProblems).toEqual([]);

    // No raw pixel padding/gap in styles.ts
    expect(stylesSource).not.toMatch(/\b(?:padding|gap|border-radius|font-size)\s*:\s*\d+px/u);
  });

  it('handles empty {} RPC mounts safely and prioritizes pending-challenge accounts in rail ordering', () => {
    expect(deriveMergedAccounts(null, null, [])).toEqual([]);
    expect(deriveMergedAccounts({} as never, {} as never, [])).toEqual([]);

    const base = deriveMergedAccounts(
      {
        configured: [
          { id: '10001', values: { platform: '5', ver: '9.1.70' } },
          { id: '10002', values: { platform: '2', ver: '9.0.90' } },
          { id: '10003', values: { platform: '5', ver: '9.1.70' } },
        ],
        runtime: {
          adapterId: 'icqq',
          generation: 1,
          revision: 1,
          needsMigration: false,
          canManage: true,
          canMigrate: false,
          canUpdate: true,
          canReplace: true,
          mutableFields: [],
          identityFields: ['id'],
          endpoints: [
            { instanceId: 'i1', canonicalId: 'c1', endpointId: '10001', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
            { instanceId: 'i2', canonicalId: 'c2', endpointId: '10002', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
            { instanceId: 'i3', canonicalId: 'c3', endpointId: '10003', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
          ],
        },
      },
      null,
      [{ id: 'c3', adapter: 'icqq', name: '10003', connected: true, status: 'online' } as never],
    );

    expect(base.map((a) => a.endpointId)).toEqual(['10001', '10002', '10003']);
    expect(accountCardBadge(base[0]!, false)).toMatchObject({ status: 'neutral', railTone: 'idle', pulse: false });
    expect(accountCardBadge(base[1]!, true)).toMatchObject({ status: 'warn', railTone: 'warning', pulse: true });
    expect(accountCardBadge(base[2]!, false)).toMatchObject({ status: 'ok', railTone: 'online', pulse: true });
    expect(resolveStandbyQrStatus(base[0]!)).toMatchObject({ tone: 'idle', pulse: false });

    const ordered = sortAccountsForRail(base, new Set(['10002']));
    expect(ordered.map((a) => a.endpointId)).toEqual(['10002', '10003', '10001']);
  });
});

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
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
import { probeQsignEndpoint, validateSafeQsignUrl } from '../src/qsign-diagnostics.js';
import { clearIcqqSessionCacheFiles, isIcqqSessionCacheFile } from '../src/session-cache.js';
import { extractSliderTicket, formatDurationMs, resolveCaptchaHelperUrl } from '../pages/index/rpc.js';
import { Client as MockIcqqClient } from './_icqq-mock.js';

const cleanupHarnesses: Awaited<ReturnType<typeof createAdapterHarness>>[] = [];
const cleanupAssists: LoginAssist[] = [];
const cleanupDirs: string[] = [];

afterEach(async () => {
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
    const { harness, call } = await createIcqqConsoleHarness({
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
      values: { commandPrefix: '$', logLevel: 'debug' },
    }, call) as Record<string, unknown>;
    expect(updateRes).toMatchObject({ saved: true });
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
    }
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
  it('extracts slider tickets from raw strings, JSON payloads, and callback URLs', () => {
    expect(extractSliderTicket('  t03abc123  ')).toBe('t03abc123');
    expect(extractSliderTicket('{"ticket":"t03json456","randstr":"@xyz"}')).toBe('t03json456');
    expect(extractSliderTicket('{"data":{"ticket":"t03nested789"}}')).toBe('t03nested789');
    expect(extractSliderTicket('https://captcha.example/done?foo=1&ticket=t03url%2Bencoded#frag')).toBe('t03url+encoded');
    expect(resolveCaptchaHelperUrl({ query: 'aid=123&sid=abc' })).toBe('/captcha-helper.html?aid=123&sid=abc');
    expect(formatDurationMs(3_665_000)).toBe('1小时 1分');
  });

  it('uses @zhin.js/console-ui primitives without native HTML controls or missing .js relative imports', () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = fs.readdirSync(pageDir).filter((f) => /\.(?:ts|tsx)$/u.test(f));
    expect(files).toContain('index.tsx');
    expect(files).not.toContain('index.ts');

    const indexSource = fs.readFileSync(path.join(pageDir, 'index.tsx'), 'utf8');
    expect(indexSource).toContain("requiredPermissions: ['icqq:read']");
    expect(indexSource).toContain('export const meta = definePage');

    const forbiddenNative = /<(?:button|input|select|textarea|table|dialog)\b/u;
    const relativeImport = /from\s+['"](\.[^'"]+)['"]/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(forbiddenNative.test(content), `${file} contains a forbidden native HTML control`).toBe(false);
      for (const match of content.matchAll(relativeImport)) {
        expect(match[1]!.endsWith('.js'), `${file} relative import "${match[1]}" must use .js`).toBe(true);
      }
    }
  });
});

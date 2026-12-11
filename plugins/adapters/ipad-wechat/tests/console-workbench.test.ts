import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SnapshotStore,
  createCapabilitySlot,
  featureId,
  rootPluginId,
  type PluginConsoleRpcCall,
  type RuntimeSnapshot,
  type TokenId,
} from 'zhin.js';
import { LoginAssist } from '@zhin.js/core';
import { loginAssistToken } from '@zhin.js/core/runtime';
import {
  AdapterIndex,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
} from 'zhin.js/adapter';
import { createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { IpadWechatAdapter } from '../src/adapter.js';
import { createIpadWechatConsoleRpc } from '../src/console.js';
import { ipadWechatConsoleSpec } from '../src/console-spec.js';
import type { IpadClient, IpadSdk, LoginStep, RunOptions, RunResult } from '../src/sdk.js';

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ipad-wechat-console-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class InteractiveFakeClient extends EventEmitter implements IpadClient {
  account: string | null = null;
  runCalls = 0;
  readonly stop = vi.fn(() => {
    this.#finishRun?.({ status: 'stopped', login: { method: null, status: 'stopped' } });
  });
  readonly close = vi.fn(async () => undefined);
  readonly fetchContactsSnapshot = vi.fn(async () => ({ items: [] }));
  readonly sendText = vi.fn(async () => ({
    return_code: 0, request_id: 'req-1', sequence: 1, state_version: 1, output: { kind: 'ok', message: 'ok' },
  }));
  readonly sendImage = vi.fn(async () => ({
    return_code: 0, request_id: 'req-2', sequence: 1, state_version: 1, output: { kind: 'ok', message: 'ok' },
  }));
  readonly downloadMediaHandle = vi.fn(async () => ({ bytes: [], path: null, mimeType: null }));

  #finishRun?: (result: RunResult) => void;

  constructor(private readonly driver: (attempt: number, client: InteractiveFakeClient, options: RunOptions) => Promise<void> | void) {
    super();
  }

  run(options: RunOptions): Promise<RunResult> {
    const attempt = ++this.runCalls;
    return new Promise<RunResult>((resolve, reject) => {
      let settled = false;
      const done = (result: RunResult) => {
        if (settled) return;
        settled = true;
        this.#finishRun = undefined;
        resolve(result);
      };
      this.#finishRun = done;
      options.signal.addEventListener('abort', () => done({ status: 'stopped', login: { method: null, status: 'aborted' } }), { once: true });
      Promise.resolve(this.driver(attempt, this, options)).catch((err) => {
        if (!settled) {
          settled = true;
          this.#finishRun = undefined;
          reject(err);
        }
      });
    });
  }
}

describe('ipad-wechat console workbench backend & contracts', () => {
  it('declares all SDK and device verification fields and marks verification.* mutable in adapter', () => {
    const keys = ipadWechatConsoleSpec.fields.map((f) => f.key);
    expect(keys).toEqual([
      'dataDir',
      'loginTimeoutMs',
      'qrPollIntervalMs',
      'heartbeatIntervalSeconds',
      'reconnect',
      'ignoreSelfMessages',
      'downloadImages',
      'verification.publicOrigin',
      'verification.host',
      'verification.port',
      'verification.key',
      'verification.cert',
      'verification.timeoutMs',
    ]);
    const adapter = new IpadWechatAdapter();
    expect(adapter.configurationUpdateFields).toEqual(
      expect.arrayContaining([
        'dataDir',
        'loginTimeoutMs',
        'qrPollIntervalMs',
        'heartbeatIntervalSeconds',
        'reconnect',
        'ignoreSelfMessages',
        'downloadImages',
        'verification.publicOrigin',
        'verification.host',
        'verification.port',
        'verification.key',
        'verification.cert',
        'verification.timeoutMs',
      ]),
    );
  });

  it('supports createIpadWechatConsoleRpc status, CAS CRUD, commandPrefix empty override, and wxid deviceAccounts', async () => {
    const dataDir = await makeTempDir();
    const root = rootPluginId();
    const repository = new MemoryDesiredRepository();
    const sdk: IpadSdk = {
      createClient: async () => new InteractiveFakeClient(async (_attempt, client) => {
        client.account = 'wxid_console_1';
        client.emit('online.ready');
      }),
    };
    const slot = createCapabilitySlot({
      owner: root,
      feature: featureId('zhin.adapter'),
      localName: 'ipad-wechat',
      source: '/fixture/adapters/ipad-wechat/index.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        login: { mode: 'interactive', challenges: ['qrcode', 'link_verify'], relogin: true, refreshQr: true },
        createAdapter: (context) => new IpadWechatAdapter(context, { sdk }),
      }),
    });
    const snapshot: RuntimeSnapshot = {
      generation: 1,
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-ipad-wechat', packageRoot: '/fixture', children: [] }]]),
      config: new Map([[root, { endpoints: [] }]]),
      capabilities: new Map([[slot.id, slot]]),
      projections: new Map(),
      resources: new Map([[root, new Map<TokenId, unknown>([[endpointEventGatewayToken.id, createTestEndpointEventGateway({ receive: async () => ({ handled: true }) })]])]]),
    };
    const index = await AdapterIndex.create([slot], snapshot, new AbortController().signal, { repository });
    await index.activate(new AbortController().signal);
    const { generation: _gen, ...storeState } = snapshot;
    const store = new SnapshotStore({ ...storeState, projections: new Map([[featureId('zhin.adapter'), index]]) });
    index.open();

    const rpc = createIpadWechatConsoleRpc({ has: () => false, use: () => { throw new Error('unused'); } }, () => ({}));
    const call: PluginConsoleRpcCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: root,
        generation: 1,
        operator: true,
        project: (id) => (id === adapterFeatureId ? index.forOwner(root) : undefined) as never,
      },
    };

    try {
      const initial = await rpc.methods.get('status')!.handler({}, call) as { runtime: { revision: number | null; mutableFields: string[] } };
      expect(initial.runtime.mutableFields).toEqual(expect.arrayContaining(['dataDir', 'commandPrefix', 'loginTimeoutMs', 'verification.publicOrigin']));

      // Rejects stale revision via CAS
      await expect(rpc.methods.get('endpoint-add')!.handler({
        id: 'wechat-main',
        values: { dataDir },
        expectedGeneration: 1,
        expectedRevision: 99,
      }, call)).rejects.toMatchObject({ code: 'conflict' });

      const added = await rpc.methods.get('endpoint-add')!.handler({
        id: 'wechat-main',
        values: { dataDir, commandPrefix: '#', reconnect: 'true', loginTimeoutMs: '120000' },
        expectedGeneration: 1,
        expectedRevision: initial.runtime.revision,
      }, call) as { runtime: { revision: number | null; endpoints: Array<{ instanceId: string }> } };

      const instanceId = added.runtime.endpoints[0]!.instanceId;

      // Update commandPrefix to explicit empty string
      const updated = await rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        id: 'wechat-main',
        values: { commandPrefix: '', qrPollIntervalMs: '1500' },
        expectedGeneration: 1,
        expectedRevision: added.runtime.revision,
      }, call) as { runtime: { revision: number | null } };

      await rpc.methods.get('endpoint-start')!.handler({
        instanceId,
        expectedGeneration: 1,
        expectedRevision: updated.runtime.revision,
      }, call);

      await vi.waitFor(async () => {
        const view = await rpc.methods.get('status')!.handler({}, call) as {
          configured: Array<{ id: string; values: Record<string, string> }>;
          deviceAccounts?: Record<string, { wxid?: string; transportState: string }>;
        };
        expect(view.deviceAccounts?.['wechat-main']).toEqual({ wxid: 'wxid_console_1', transportState: 'open' });
        expect(view.configured[0]?.values.qrPollIntervalMs).toBe('1500');
      });

      const statusNow = await rpc.methods.get('status')!.handler({}, call) as { runtime: { revision: number | null } };
      const stopped = await rpc.methods.get('endpoint-stop')!.handler({
        instanceId,
        expectedGeneration: 1,
        expectedRevision: statusNow.runtime.revision,
      }, call) as { runtime: { revision: number | null } };

      await rpc.methods.get('endpoint-remove')!.handler({
        instanceId,
        expectedGeneration: 1,
        expectedRevision: stopped.runtime.revision,
      }, call);

      const finalStatus = await rpc.methods.get('status')!.handler({}, call) as { configured: unknown[] };
      expect(finalStatus.configured).toHaveLength(0);
    } finally {
      await store.close();
      await index.stop();
    }
  });

  it('forwards QR expires_at into LoginAssist and triggers a fresh QR attempt on refreshChallenge', async () => {
    const dataDir = await makeTempDir();
    const assist = new LoginAssist();
    let emitSecondOnline!: () => void;
    const futureSec = Math.floor(Date.now() / 1000) + 180;
    const clients: InteractiveFakeClient[] = [];

    const sdk: IpadSdk = {
      createClient: async () => {
        const idx = clients.length + 1;
        const client = new InteractiveFakeClient(async (_attempt, c, opts) => {
          const step: LoginStep = {
            return_code: 0,
            request_id: `qr-${idx}`,
            sequence: 1,
            state_version: 1,
            output: {
              kind: 'qr_code',
              message: 'scan',
              accepted: true,
              image: [0x89, 0x50, 0x4e, 0x47],
              expires_at: futureSec + idx * 10,
            },
          };
          await opts.onLoginStep?.(step);
          if (idx >= 2) {
            await new Promise<void>((resolve) => {
              emitSecondOnline = () => {
                c.account = 'wxid_rescanned';
                c.emit('online.ready');
                resolve();
              };
            });
          }
        });
        clients.push(client);
        return client;
      },
    };

    const root = rootPluginId();
    const slot = createCapabilitySlot({
      owner: root,
      feature: featureId('zhin.adapter'),
      localName: 'ipad-wechat',
      source: '/fixture/adapters/ipad-wechat/index.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        login: { mode: 'interactive', challenges: ['qrcode', 'link_verify'], relogin: true, refreshQr: true },
        createAdapter: (context) => new IpadWechatAdapter(context, { sdk }),
      }),
    });
    const snapshot: RuntimeSnapshot = {
      generation: 1,
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-ipad-wechat', packageRoot: '/fixture', children: [] }]]),
      config: new Map([[root, { endpoints: [{ id: 'qr-bot', dataDir }] }]]),
      capabilities: new Map([[slot.id, slot]]),
      projections: new Map(),
      resources: new Map([[root, new Map<TokenId, unknown>([
        [endpointEventGatewayToken.id, createTestEndpointEventGateway({ receive: async () => ({ handled: true }) })],
        [loginAssistToken.id, assist],
      ])]]),
    };
    const index = await AdapterIndex.create([slot], snapshot, new AbortController().signal);
    const { generation: _gen, ...storeState } = snapshot;
    const store = new SnapshotStore({ ...storeState, projections: new Map([[featureId('zhin.adapter'), index]]) });
    index.open();

    const startPromise = index.start(new AbortController().signal);
    try {
      await vi.waitFor(() => {
        const flow = assist.getFlow('ipad-wechat', 'qr-bot');
        const challengeStep = flow?.steps.find((s) => s.challenge);
        expect(challengeStep?.challenge?.media?.qrImage).toMatch(/^data:image\/png;base64,/);
        expect(challengeStep?.challenge?.media?.refreshable).toBe(true);
        expect(challengeStep?.challenge?.expiresAt).toBe((futureSec + 10) * 1000);
      });

      const entry = index.adapter(slot.id)!.list()[0]!;
      const control = index.loginControl(entry.canonicalId, { assertActive: () => undefined });
      expect(control?.refreshChallenge).toBeTypeOf('function');
      await control!.refreshChallenge!({});

      await vi.waitFor(() => {
        expect(clients).toHaveLength(2);
        const flow = assist.getFlow('ipad-wechat', 'qr-bot');
        const challengeStep = [...(flow?.steps ?? [])].reverse().find((s) => s.challenge);
        expect(challengeStep?.challenge?.expiresAt).toBe((futureSec + 20) * 1000);
      });

      emitSecondOnline();
      await startPromise;
      const liveEndpoint = index.adapter(slot.id)!.getEndpoint(entry.instanceId);
      expect(liveEndpoint?.account).toBe('wxid_rescanned');
    } finally {
      await store.close();
      await index.stop();
    }
  });

  it('pages/index custom TSX workbench satisfies contract, security, RPC, and non-colliding keyword rules', () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const indexTsx = readFileSync(path.join(pagesDir, 'index.tsx'), 'utf8');
    const workbenchTs = readFileSync(path.join(pagesDir, 'workbench.ts'), 'utf8');
    const dialogsTsx = readFileSync(path.join(pagesDir, 'AccountDialogs.tsx'), 'utf8');
    const listTsx = readFileSync(path.join(pagesDir, 'AccountList.tsx'), 'utf8');
    const qrTsx = readFileSync(path.join(pagesDir, 'QrLoginPanel.tsx'), 'utf8');
    const combined = [indexTsx, workbenchTs, dialogsTsx, listTsx, qrTsx].join('\n');

    expect(indexTsx).not.toContain('AdapterConsolePage');
    expect(indexTsx).toContain('requiredPermissions');
    expect(indexTsx).not.toMatch(/\bsection\s*:/);
    expect(indexTsx).toContain("'zh-CN'");
    expect(indexTsx).toContain('en:');
    expect(combined).toContain('res.text()');
    expect(combined).toContain('JSON.parse');
    expect(combined).toContain('handleUnauthorized');
    expect(combined).toContain('useLocale');
    expect(combined).toContain('resolvePluginId');
    expect(combined).toContain('/scope/');
    expect(combined).not.toContain('Math.random');
    expect(dialogsTsx).toContain('prefill');
  });

  it('uses distinct EmptyState titles in zh-CN and en across QrLoginPanel and AccountList', () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const qrTsx = readFileSync(path.join(pagesDir, 'QrLoginPanel.tsx'), 'utf8');
    const listTsx = readFileSync(path.join(pagesDir, 'AccountList.tsx'), 'utf8');
    const workbenchTs = readFileSync(path.join(pagesDir, 'workbench.ts'), 'utf8');

    const qrTitleMatch = qrTsx.match(/<EmptyState[\s\S]*?title=\{t\('([^']+)'\)\}/);
    const listTitleMatch = listTsx.match(/<EmptyState[\s\S]*?title=\{t\('([^']+)'\)\}/);
    expect(qrTitleMatch?.[1]).toBeTruthy();
    expect(listTitleMatch?.[1]).toBeTruthy();
    expect(qrTitleMatch![1]).not.toBe(listTitleMatch![1]);

    const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const qrEnMatch = workbenchTs.match(new RegExp(`'${escapeRegExp(qrTitleMatch![1])}':\\s*'([^']+)'`));
    const listEnMatch = workbenchTs.match(new RegExp(`'${escapeRegExp(listTitleMatch![1])}':\\s*'([^']+)'`));
    expect(qrEnMatch?.[1]).toBeTruthy();
    expect(listEnMatch?.[1]).toBeTruthy();
    expect(qrEnMatch![1]).not.toBe(listEnMatch![1]);
  });
});

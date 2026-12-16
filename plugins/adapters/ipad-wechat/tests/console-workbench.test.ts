import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConsoleUiI18nProvider,
  PageChromeProvider,
  createPageChromeStore,
} from '@zhin.js/console-ui';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import { AccountList } from '../pages/index/AccountList.js';
import { QrLoginPanel } from '../pages/index/QrLoginPanel.js';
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
import IpadWechatWorkbenchPage, { meta as ipadWechatPageMeta } from '../pages/index/index.js';
import {
  accountStatusMeta,
  buildAccountViews,
  callPluginRpc,
  isAccountPendingLogin,
  normalizeDrift,
  normalizeStatus,
  sortAccountsForRail,
} from '../pages/index/workbench.js';

const consoleUiRequire = createRequire(
  path.resolve(import.meta.dirname, '../../../../packages/console/ui/package.json'),
);
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = consoleUiRequire('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

/**
 * Strips `<style>...</style>` blocks with linear index scanning so SSR markup tests
 * never rely on `<style...>` regular expressions.
 */
function stripStyleBlocks(html: string): string {
  const parts: string[] = [];
  let cursor = 0;
  const lower = html.toLowerCase();
  while (cursor < html.length) {
    const start = lower.indexOf('<style', cursor);
    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }
    if (start > cursor) {
      parts.push(html.slice(cursor, start));
    }
    const closeStart = lower.indexOf('</style>', start);
    if (closeStart === -1) break;
    cursor = closeStart + '</style>'.length;
  }
  return parts.join('');
}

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

  it('uses distinct EmptyState titles in zh-CN and en across QrLoginPanel and AdapterEmptyGuide', () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const qrTsx = readFileSync(path.join(pagesDir, 'QrLoginPanel.tsx'), 'utf8');
    const indexTsx = readFileSync(path.join(pagesDir, 'index.tsx'), 'utf8');
    const workbenchTs = readFileSync(path.join(pagesDir, 'workbench.ts'), 'utf8');

    const qrTitleMatch = qrTsx.match(/<EmptyState[\s\S]*?title=\{t\('([^']+)'\)\}/);
    const guideTitleMatch = indexTsx.match(/<AdapterEmptyGuide[\s\S]*?title=\{t\('([^']+)'\)\}/);
    expect(qrTitleMatch?.[1]).toBeTruthy();
    expect(guideTitleMatch?.[1]).toBeTruthy();
    expect(qrTitleMatch![1]).not.toBe(guideTitleMatch![1]);

    const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const qrEnMatch = workbenchTs.match(new RegExp(`'${escapeRegExp(qrTitleMatch![1])}':\\s*'([^']+)'`));
    const guideEnMatch = workbenchTs.match(new RegExp(`'${escapeRegExp(guideTitleMatch![1])}':\\s*'([^']+)'`));
    expect(qrEnMatch?.[1]).toBeTruthy();
    expect(guideEnMatch?.[1]).toBeTruthy();
    expect(qrEnMatch![1]).not.toBe(guideEnMatch![1]);
  });

  it('uses @zhin.js/console-ui workbench primitives, clean .js imports, and passes static UI rules 1-6', () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = readdirSync(pagesDir).filter((file) => /\.(?:ts|tsx)$/u.test(file));
    expect(files).toContain('index.tsx');
    expect(files).not.toContain('index.ts');

    const indexSource = readFileSync(path.join(pagesDir, 'index.tsx'), 'utf8');
    const listSource = readFileSync(path.join(pagesDir, 'AccountList.tsx'), 'utf8');
    const qrSource = readFileSync(path.join(pagesDir, 'QrLoginPanel.tsx'), 'utf8');
    const dialogsSource = readFileSync(path.join(pagesDir, 'AccountDialogs.tsx'), 'utf8');
    const stylesSource = readFileSync(path.join(pagesDir, 'styles.ts'), 'utf8');
    const iconsSource = readFileSync(path.join(pagesDir, 'icons.tsx'), 'utf8');

    expect(iconsSource).toContain('strokeWidth={strokeWidth}');

    const forbiddenNative = /<(?:button|input|select|textarea|table|dialog)\b/u;
    const offScaleSpacing = /\b(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y)-0\.5\b/u;
    const relativeImport = /from\s+['"](\.[^'"]+)['"]/gu;
    for (const file of files) {
      const content = readFileSync(path.join(pagesDir, file), 'utf8');
      expect(forbiddenNative.test(content), `${file} contains a forbidden native HTML control`).toBe(false);
      expect(offScaleSpacing.test(content), `${file} contains forbidden 0.5 spacing`).toBe(false);
      for (const match of content.matchAll(relativeImport)) {
        expect(match[1]?.endsWith('.js'), `${file} relative import "${match[1]}" must use .js`).toBe(true);
      }
    }

    // Soft-card workbench primitives wired cleanly (no legacy hero/rail/master-detail/pipeline)
    expect(indexSource).toContain('AdapterWorkbenchShell');
    expect(indexSource).toContain('AdapterEmptyGuide');
    expect(indexSource).not.toContain('WorkbenchHero');
    expect(indexSource).not.toContain('MasterDetailWorkbench');
    expect(indexSource).not.toContain('PipelineFlow');
    expect(indexSource).not.toContain('StatGrid');
    expect(listSource).toContain('AdapterAccountCard');
    expect(listSource).not.toContain('BotRailItem');
    expect(qrSource).toContain('QrStageCard');
    expect(dialogsSource).toContain('WorkbenchDrawer');
    expect(dialogsSource).toContain('size="wide"');
    expect(dialogsSource).toContain('<Alert variant="destructive">');
    expect(dialogsSource).toContain('ConfirmDialog');

    // No hardcoded hex colors in styles.ts
    expect(stylesSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);

    // Operational RPC capabilities & chat deep-link preserved
    expect(indexSource).toContain("'endpoint.test'");
    expect(indexSource).toContain('endpoint-drift');
    expect(indexSource).toContain('endpoint-import');
    expect(indexSource).toContain('endpoint-writeback');
    expect(indexSource).not.toMatch(/callConsoleRpc\s*(?:<[^>]*>)?\s*\(\s*`plugin\./u);

    // Metadata rules
    expect(ipadWechatPageMeta.requiredPermissions).toEqual(['ipad-wechat:read']);
    expect((ipadWechatPageMeta as { section?: unknown }).section).toBeUndefined();
    const keywords = ipadWechatPageMeta.keywords;
    expect(Boolean(keywords) && !(keywords instanceof Array)).toBe(true);
    if (keywords && !(keywords instanceof Array)) {
      expect(keywords['zh-CN']).not.toContain(ipadWechatPageMeta.title);
      expect(keywords.en).not.toContain('iPad WeChat');
    }

    // Static page UI rules 1-6
    const report = checkPluginPageUi(path.resolve(import.meta.dirname, '..'));
    expect(report.findings).toEqual([]);
    expect(report.directiveProblems).toEqual([]);

    // No raw pixel spacing or font sizing in styles.ts
    expect(stylesSource).not.toMatch(/\b(?:padding|gap|border-radius|font-size)\s*:\s*\d+px/u);
  });

  it('normalizes empty/null status and drift payloads, derives status badges, and orders pending login items first', () => {
    expect(normalizeStatus(null).configured).toEqual([]);
    expect(normalizeStatus({}).configured).toEqual([]);

    expect(normalizeDrift(null)).toEqual({
      inSync: true,
      hasDrift: false,
      canImport: false,
      canWriteback: false,
      entries: [],
    });
    expect(normalizeDrift({
      inSync: false,
      configPath: 'zhin.config.yml',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'ipad-1', kind: 'changed', fields: ['apiUrl', 'commandPrefix'] }],
    })).toEqual({
      inSync: false,
      hasDrift: true,
      configPath: 'zhin.config.yml',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'ipad-1', kind: 'changed', fields: ['apiUrl', 'commandPrefix'] }],
    });
    expect(normalizeDrift({
      hasDrift: true,
      entries: [{ id: 'ipad-legacy', state: 'missing_in_config' }],
    })).toEqual({
      inSync: false,
      hasDrift: true,
      canImport: false,
      canWriteback: false,
      entries: [{ id: 'ipad-legacy', kind: 'missing_in_config' }],
    });

    const status = normalizeStatus({
      configured: [
        { id: 'ipad-offline', instanceId: 'i1', values: { protocol: 'ipad' } },
        { id: 'ipad-pending', instanceId: 'i2', values: { protocol: 'ipad' } },
        { id: 'ipad-online', instanceId: 'i3', values: { protocol: 'ipad' } },
      ],
      runtime: {
        adapterId: 'ipad-wechat',
        generation: 2,
        revision: 1,
        endpoints: [
          { instanceId: 'i1', canonicalId: 'ipad-offline', endpointId: 'ipad-offline', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
          { instanceId: 'i2', canonicalId: 'ipad-pending', endpointId: 'ipad-pending', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: false, startPhase: 'awaiting_assist' },
          { instanceId: 'i3', canonicalId: 'ipad-online', endpointId: 'ipad-online', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
        ],
      },
    });
    const views = buildAccountViews(
      status,
      [
        { name: 'ipad-online', adapter: 'ipad-wechat', endpoint: { adapter: 'ipad-wechat', id: 'ipad-online' }, connected: true, status: 'online', phase: 'online' } as never,
      ],
      [],
      [],
    );
    const ordered = sortAccountsForRail(views);
    expect(ordered.map((item) => item.id)).toEqual(['ipad-pending', 'ipad-online', 'ipad-offline']);

    const mockI18n = { locale: 'zh-CN' as const, t: (key: string) => key };
    expect(accountStatusMeta(ordered[0]!, mockI18n)).toMatchObject({ kind: 'progress', railTone: 'warning', pulse: true });
    expect(accountStatusMeta(ordered[1]!, mockI18n)).toMatchObject({ kind: 'ok', railTone: 'online', pulse: true });
    expect(accountStatusMeta(ordered[2]!, mockI18n)).toMatchObject({ kind: 'neutral', railTone: 'idle', pulse: false });
  });

  it('shows the login failure reason and drops the stale QR of a failed flow', () => {
    const status = normalizeStatus({
      configured: [{ id: 'ipad-failed', instanceId: 'i1', values: {} }],
      runtime: {
        adapterId: 'ipad-wechat', generation: 1, revision: 1,
        endpoints: [{ instanceId: 'i1', canonicalId: 'ipad-failed', endpointId: 'ipad-failed', revision: 1, desiredEnabled: true, epoch: 1,
          started: false, admitted: false, startPhase: 'failed', startFailure: { code: 'IpadWechatLoginError', category: 'unknown', message: 'The account failed to start (IpadWechatLoginError)' } }],
      },
    });
    const failedFlow = {
      id: 'f1', adapter: 'ipad-wechat', endpointKey: 'ipad-failed', startedAt: 1, updatedAt: 2, revision: 3, attempt: 1, state: 'failed',
      steps: [{ id: 's1', kind: 'challenge', status: 'failed', title: '微信扫码登录', at: 1,
        challenge: { id: 'c1', kind: 'qrcode', title: '微信扫码登录', actions: [], media: { qrImage: 'data:image/png;base64,AAAA' } } }],
      lastOutcome: { result: 'failed', code: 'challenge_expired', message: '二维码已过期，点「刷新二维码」或重新启动账号会生成新的二维码' },
    } as never;
    const [view] = buildAccountViews(status, [], [failedFlow], []);
    expect(view!.lastErrorMessage).toMatch(/二维码已过期/u);
    expect(view!.qrChallenge).toBeUndefined();
    expect(isAccountPendingLogin(view!)).toBe(false);
  });

  it('renders empty workbench and populated QR/online stages via SSR safely without throwing', () => {
    const store = createPageChromeStore();
    const loadingMarkup = renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(
          PageChromeProvider,
          { store },
          React.createElement(IpadWechatWorkbenchPage),
        ),
      ),
    );
    const loadingHtml = stripStyleBlocks(loadingMarkup);
    expect(loadingHtml).toContain('正在加载账号与二维码状态…');
    expect(loadingHtml).not.toContain('权限不足或仅只读查看：无法修改账号配置');

    const emptyMarkup = renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(
          PageChromeProvider,
          { store },
          React.createElement(IpadWechatWorkbenchPage, { initialStatus: {} }),
        ),
      ),
    );
    const emptyHtml = stripStyleBlocks(emptyMarkup);
    expect(emptyHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(emptyHtml).toContain('data-slot="adapter-empty-guide"');
    expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
    expect(emptyHtml).not.toContain('data-slot="master-detail-workbench"');
    expect(emptyHtml).toContain('微信 iPad');
    expect(emptyHtml).toContain('等待接入微信号');

    const mockI18n = { locale: 'zh-CN' as const, t: (key: string) => key };
    const status = normalizeStatus({
      configured: [
        { id: 'ipad-pending', instanceId: 'i-p', values: { protocol: 'ipad' } },
        { id: 'ipad-online', instanceId: 'i-o', values: { protocol: 'ipad' } },
      ],
      runtime: {
        adapterId: 'ipad-wechat',
        generation: 1,
        revision: 1,
        endpoints: [
          { instanceId: 'i-p', canonicalId: 'ipad-pending', endpointId: 'ipad-pending', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: false, startPhase: 'awaiting_assist' },
          { instanceId: 'i-o', canonicalId: 'ipad-online', endpointId: 'ipad-online', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
        ],
      },
    });
    const populatedAccounts = sortAccountsForRail(buildAccountViews(
      status,
      [{ name: 'ipad-online', adapter: 'ipad-wechat', endpoint: { adapter: 'ipad-wechat', id: 'ipad-online' }, connected: true, status: 'online', phase: 'online', nickname: 'iPad Bot' } as never],
      [{
        id: 'flow-ssr-1',
        revision: 1,
        adapter: 'ipad-wechat',
        endpointKey: 'ipad-pending',
        state: 'active',
        currentStep: 'scan',
        steps: [{
          id: 'scan',
          kind: 'qr',
          title: '等待扫码确认',
          status: 'active',
          taskId: 'task-ssr-1',
          challenge: {
            kind: 'qr',
            title: 'iPad 微信扫码登录',
            expiresAt: Date.now() + 120_000,
            media: { qrImage: 'data:image/png;base64,iVBORw0KGgo=', expiresAt: Date.now() + 120_000 },
          },
        }],
      } as never],
      [],
    ));

    const cardMarkup = stripStyleBlocks(renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(AccountList, {
          accounts: populatedAccounts,
          selectedId: 'ipad-pending',
          canWrite: true,
          busyId: null,
          onSelectAccount: () => undefined,
          onToggleStart: () => undefined,
          i18n: mockI18n,
        }),
      ),
    ));
    expect(cardMarkup.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(cardMarkup).not.toContain('data-slot="bot-rail-item"');
    expect(cardMarkup).toContain('ipad-pending');
    expect(cardMarkup).toContain('iPad Bot');

    const qrStageMarkup = stripStyleBlocks(renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(QrLoginPanel, {
          accounts: populatedAccounts,
          selectedAccount: populatedAccounts[0] ?? null,
          canWrite: true,
          canAdd: true,
          busyId: null,
          testingId: null,
          testFeedback: undefined,
          onRefreshQr: () => undefined,
          onCancelQr: () => undefined,
          onStartAccount: () => undefined,
          onTestConnection: () => undefined,
          onEdit: () => undefined,
          onOpenAdd: () => undefined,
          i18n: mockI18n,
        }),
      ),
    ));
    expect(qrStageMarkup).toContain('data-slot="qr-stage-card"');
    expect(qrStageMarkup).toContain('console-wb-qr-frame');

    const onlineStageMarkup = stripStyleBlocks(renderToStaticMarkup(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(QrLoginPanel, {
          accounts: populatedAccounts,
          selectedAccount: populatedAccounts[1] ?? null,
          canWrite: true,
          canAdd: true,
          busyId: null,
          testingId: null,
          testFeedback: undefined,
          onRefreshQr: () => undefined,
          onCancelQr: () => undefined,
          onStartAccount: () => undefined,
          onTestConnection: () => undefined,
          onEdit: () => undefined,
          onOpenAdd: () => undefined,
          i18n: mockI18n,
        }),
      ),
    ));
    expect(onlineStageMarkup).toContain('/scope/ipad-wechat/ipad-online');
  });

  it('wraps plugin.<id>.* payloads in { data } via callPluginRpc', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ success: true, data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8086' } });
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => undefined });
    try {
      const payload = { id: 'wx-1', values: { dataDir: 'data/wx-1' }, expectedGeneration: 1, expectedRevision: 0 };
      const res = await callPluginRpc<{ ok: boolean }>('root/ipad-wechat', 'endpoint-add', payload);
      expect(res).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const init = fetchMock.mock.calls[0]![1]!;
      const body = JSON.parse(String(init.body)) as { type?: string; data?: unknown };
      expect(body.type).toBe('plugin.root/ipad-wechat.endpoint-add');
      expect(body.data).toEqual(payload);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

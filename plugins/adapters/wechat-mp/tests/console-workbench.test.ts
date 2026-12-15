import { createTestEventGateway } from '../../test-utils/endpoint.js';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { createHttpHost } from '@zhin.js/host-http/node';
import {
  SnapshotStore,
  childPluginId,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type CapabilityId,
  type PluginConsoleRpcCall,
  type PluginId,
  type PluginNodeSnapshot,
  type SnapshotState,
  type TokenId,
} from 'zhin.js';
import {
  AdapterIndex,
  AdapterManagementError,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
  type AdapterConsoleResources,
  type AdapterContext,
  type EndpointDesiredRecord,
  type EndpointDesiredRepository,
  type EndpointDesiredSnapshot,
} from 'zhin.js/adapter';
import { WeChatMpAdapter } from '../src/adapter.js';
import { createWechatMpConsoleRpc, type WechatMpWorkbenchResponse } from '../src/console.js';
import { wechatMpConsoleSpec } from '../src/console-spec.js';
import type { WeChatMpFetch } from '../src/client.js';
import { WeChatMpEndpoint } from '../src/endpoint.js';
import { resolveWeChatMpConfig, type WeChatMpEndpointConfig } from '../src/protocol.js';
import WechatMpWorkbenchPage, { meta } from '../pages/index/index.js';
import { WECHAT_MP_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import {
  buildWechatMpSaveValues,
  callPluginRpc,
  emptyWechatMpFormValues,
  generateEncodingAESKey,
  generateVerificationToken,
  importWechatMpEndpoint,
  mergeWechatMpAccounts,
  normalizeEndpointSummaries,
  normalizeWebhookPathClient,
  normalizeWechatMpDrift,
  normalizeWechatMpStatus,
  normalizeWechatMpWorkbench,
  testWechatMpEndpoint,
  writebackWechatMpEndpoints,
} from '../pages/index/rpc.js';
import { validateWechatMpForm, WechatMpAccountForm } from '../pages/index/WechatMpAccountForm.js';

(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(__dirname, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
const { renderToString } = consoleUiRequire('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/console-ui/tailwind-classes');

const cleanupCallbacks: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const close of cleanupCallbacks.splice(0).reverse()) {
    await close();
  }
});

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    React.createElement(
      ConsoleUiI18nProvider,
      { locale },
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(WechatMpWorkbenchPage, props),
      ),
    ),
  );
}

function assertNoNestedButtons(html: string): void {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/giu;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    } else {
      expect(depth, `nested <button> detected near: ${html.slice(match.index, match.index + 80)}`).toBe(0);
      depth += 1;
    }
  }
  expect(depth).toBe(0);
}

class InMemoryEndpointRepository implements EndpointDesiredRepository {
  readonly state = new Map<CapabilityId, EndpointDesiredSnapshot>();

  async load(id: CapabilityId): Promise<EndpointDesiredSnapshot | undefined> {
    return structuredClone(this.state.get(id));
  }

  async compareAndSet(
    id: CapabilityId,
    expected: number | null,
    endpoints: readonly EndpointDesiredRecord[],
    commitId?: string,
  ): Promise<EndpointDesiredSnapshot> {
    if ((this.state.get(id)?.revision ?? null) !== expected) {
      throw new AdapterManagementError('conflict', 'synthetic revision conflict');
    }
    const next = structuredClone({ revision: (expected ?? 0) + 1, endpoints, commitId });
    this.state.set(id, next);
    return next;
  }
}

class TestWeChatMpAdapter extends WeChatMpAdapter {
  constructor(private readonly http: ReturnType<typeof createHttpHost>) {
    super({ use: () => http } as unknown as AdapterContext<WeChatMpEndpointConfig>);
  }

  protected override createEndpoint(
    rawConfig: Parameters<WeChatMpAdapter['createEndpoint']>[0],
    execution: Parameters<WeChatMpAdapter['createEndpoint']>[1],
  ): WeChatMpEndpoint {
    const config = resolveWeChatMpConfig(rawConfig);
    return new WeChatMpEndpoint({
      id: execution.canonicalId,
      config,
      http: this.http,
      gateway: createTestEventGateway({ receive: vi.fn(async () => ({ matched: false })), send: vi.fn(async () => 'ok') }),
      fetch: vi.fn(async () => ({
        data: { access_token: 'wx_runtime_access_token_do_not_expose', expires_in: 7200 },
      })) as unknown as WeChatMpFetch,
    });
  }
}

async function createWechatMpFixture(config: Record<string, unknown> = {}) {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  const root = rootPluginId();
  const owner = childPluginId(root, 'wechat-mp');
  const source = { path: '/wechat/webhook', encryptMode: 'plain', replyMode: 'passive', endpoints: [], ...config };
  const repository = new InMemoryEndpointRepository();
  const adapter = new TestWeChatMpAdapter(http);
  const slot = createCapabilitySlot({
    owner,
    feature: adapterFeatureId,
    localName: 'wechat-mp',
    source: '/fixture/adapters/wechat-mp/index.ts',
    definition: defineAdapter({
      capabilities: ['inbound', 'outbound'],
      createAdapter: () => adapter,
    }),
  });
  repository.state.set(slot.id, { revision: 1, endpoints: [] });

  const state: SnapshotState = {
    root,
    tree: new Map<PluginId, PluginNodeSnapshot>([
      [root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [owner] }],
      [owner, { id: owner, parent: root, instanceKey: String(owner), packageName: '@zhin.js/adapter-wechat-mp', packageRoot: '/fixture/wechat-mp', children: [] }],
    ]),
    config: new Map([[owner, source]]),
    capabilities: new Map([[slot.id, slot]]),
    projections: new Map(),
    resources: new Map([
      [
        owner,
        new Map<TokenId, unknown>([
          [
            endpointEventGatewayToken.id,
            {
              async run<T>(receive: (receipt: unknown) => T | Promise<T>) {
                return receive({ receive: async () => undefined, platform: async () => undefined });
              },
              receive: async () => undefined,
            },
          ],
        ]),
      ],
    ]),
  };

  const index = await AdapterIndex.create(
    [slot],
    createSnapshotView(0, state),
    new AbortController().signal,
    { repository },
  );
  await index.activate(new AbortController().signal);
  const store = new SnapshotStore({ ...state, projections: new Map([[adapterFeatureId, index]]) });
  cleanupCallbacks.push(() => store.close(), () => index.stop(), () => http.close());

  const rpc = createWechatMpConsoleRpc({} as AdapterConsoleResources, () => source);
  const call = (): PluginConsoleRpcCall => ({
    signal: new AbortController().signal,
    runtime: {
      owner,
      generation: 0,
      operator: true,
      project: () => index.forOwner(owner),
    },
  });

  return { owner, rpc, call };
}

describe('wechat-mp console workbench', () => {
  it('exposes workbench diagnostics without leaking secrets and enforces CAS/replace mutations', async () => {
    const fixture = await createWechatMpFixture();
    const call = fixture.call();

    const aesKey43 = generateEncodingAESKey();
    expect(aesKey43).toMatch(/^[A-Za-z0-9]{43}$/u);

    const added = await fixture.rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'wx-main',
        expectedGeneration: 0,
        expectedRevision: 1,
        values: {
          appId: 'wx1234567890abcdef',
          appSecret: 'wx_secret_must_never_leak',
          token: 'wx_token_must_never_leak',
          encryptMode: 'secure',
          encrypt: 'true',
          encodingAESKey: aesKey43,
          replyMode: 'customer_service',
          passiveReplyTimeoutMs: '3500',
          path: '/wechat/custom',
        },
      },
      call,
    ) as { instanceId: string; runtime: { generation: number; revision: number } };

    const startedRes = await fixture.rpc.methods.get('endpoint-start')!.handler(
      {
        id: 'wx-main',
        instanceId: added.instanceId,
        expectedGeneration: added.runtime.generation,
        expectedRevision: added.runtime.revision,
      },
      call,
    ) as { runtime: { generation: number; revision: number } };

    await vi.waitFor(async () => {
      const currentWb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as WechatMpWorkbenchResponse;
      expect(currentWb.endpoints?.[0]).toMatchObject({ started: true });
    });

    const wb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as WechatMpWorkbenchResponse;
    const serialized = JSON.stringify(wb);
    expect(serialized).not.toContain('wx_secret_must_never_leak');
    expect(serialized).not.toContain('wx_token_must_never_leak');
    expect(serialized).not.toContain(aesKey43);
    expect(serialized).not.toContain('wx_runtime_access_token_do_not_expose');

    expect(wb.endpoints).toHaveLength(1);
    expect(wb.endpoints![0]).toMatchObject({
      id: 'wx-main',
      appId: 'wx1234567890abcdef',
      path: '/wechat/custom',
      encryptMode: 'secure',
      encrypt: true,
      replyMode: 'customer_service',
      passiveReplyTimeoutMs: 3500,
      encodingAESKeyConfigured: true,
      tokenActive: true,
    });

    const updated = await fixture.rpc.methods.get('endpoint-update')!.handler(
      {
        id: 'wx-main',
        expectedGeneration: startedRes.runtime.generation,
        expectedRevision: startedRes.runtime.revision,
        values: {
          replyMode: 'passive',
          passiveReplyTimeoutMs: '4200',
        },
      },
      call,
    ) as { runtime: { generation: number; revision: number } };

    await vi.waitFor(async () => {
      const wbAfterUpdate = await fixture.rpc.methods.get('workbench')!.handler({}, call) as WechatMpWorkbenchResponse;
      expect(wbAfterUpdate.endpoints![0]).toMatchObject({
        replyMode: 'passive',
        passiveReplyTimeoutMs: 4200,
      });
    });

    await expect(
      fixture.rpc.methods.get('endpoint-update')!.handler(
        {
          id: 'wx-main',
          expectedGeneration: updated.runtime.generation,
          expectedRevision: updated.runtime.revision - 1,
          values: { passiveReplyTimeoutMs: '4000' },
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    const statusBefore = await fixture.rpc.methods.get('status')!.handler({}, call) as {
      runtime: { endpoints: Array<{ id: string; instanceId: string }> };
    };
    const instanceId = statusBefore.runtime.endpoints[0]!.instanceId;
    await fixture.rpc.methods.get('endpoint-replace')!.handler(
      {
        instanceId,
        id: 'wx-main-rotated',
        expectedGeneration: updated.runtime.generation,
        expectedRevision: updated.runtime.revision,
        values: {
          appId: 'wx1234567890abcdef',
          appSecret: 'wx_new_secret_never_leak',
          token: 'wx_new_token_never_leak',
          encryptMode: 'plain',
          encrypt: 'false',
        },
      },
      call,
    );

    const wbAfterReplace = await fixture.rpc.methods.get('workbench')!.handler({}, call) as WechatMpWorkbenchResponse;
    expect(wbAfterReplace.endpoints!.map((e) => e.id)).toEqual(['wx-main-rotated']);
    expect(JSON.stringify(wbAfterReplace)).not.toContain('wx_new_secret_never_leak');
  });

  it('defensively normalizes empty {}, null, and malformed inputs and builds endpoint.test / drift payloads', async () => {
    for (const input of [{}, null, undefined, 'bad', 42]) {
      const status = normalizeWechatMpStatus(input);
      expect(status.adapterKey).toBe('wechat-mp');
      expect(status.runtimeEndpoints).toEqual([]);
      expect(status.configured).toEqual([]);
      const wb = normalizeWechatMpWorkbench(input);
      expect(wb.endpoints).toEqual([]);
      expect(normalizeEndpointSummaries(input)).toEqual([]);
      expect(normalizeWechatMpDrift(input)).toEqual({
        authority: 'config',
        entries: [],
        unverifiedIds: [],
        canImport: false,
        canWriteback: false,
        hasDivergence: false,
      });
    }

    const consoleOnlyDrift = normalizeWechatMpDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'console-mp', kind: 'snapshot_only', origin: 'console' }],
    });
    expect(consoleOnlyDrift.hasDivergence).toBe(false);

    const diverged = normalizeWechatMpDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [{ id: 'yaml-mp', kind: 'config_only', desiredEnabled: true }],
    });
    expect(diverged.hasDivergence).toBe(true);

    const merged = mergeWechatMpAccounts(
      normalizeWechatMpStatus({
        configured: [{ id: 'wx-a', instanceId: 'inst-a', values: { appId: 'wx111', path: '/wechat/a' } }],
        runtime: {
          generation: 1,
          revision: 2,
          endpoints: [
            { instanceId: 'inst-a', canonicalId: 'wechat-mp~wx-a', endpointId: 'wx-a', desiredEnabled: true, started: true },
            { instanceId: 'inst-rm', canonicalId: 'wechat-mp~wx-rm', endpointId: 'wx-rm', desiredEnabled: false, started: false, removed: true },
          ],
        },
      }),
      normalizeWechatMpWorkbench({}),
      normalizeEndpointSummaries({
        endpoints: [{ id: 'wechat-mp~wx-a', endpoint: { id: 'wechat-mp~wx-a', adapter: 'wechat-mp' }, name: 'wx-a', adapter: 'wechat-mp', connected: true, status: 'online' }],
      }),
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]!.id).toBe('wx-a');

    const token = generateVerificationToken();
    const aes = generateEncodingAESKey();
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/u);
    expect(aes).toMatch(/^[A-Za-z0-9]{43}$/u);
    expect(normalizeWebhookPathClient('wechat/hook')).toBe('/wechat/hook');
    expect(normalizeWebhookPathClient('')).toBe('/wechat/webhook');

    const storage = new Map<string, string>([['zhin_api_token', 'tok_stale']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', {
      location: { origin: 'https://bot.example.com' },
      dispatchEvent,
    });
    vi.stubGlobal('CustomEvent', class CustomEvent {
      constructor(readonly type: string) {}
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ success: false, error: { code: 'unauthorized', message: 'Expired' } }),
      })),
    );

    await expect(callPluginRpc('wechat-mp', 'status', {})).rejects.toMatchObject({ status: 401 });
    expect(storage.has('zhin_api_token')).toBe(false);
    expect(dispatchEvent).toHaveBeenCalled();

    const calls: Array<{ type: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ type: String(body.type ?? ''), body });
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, data: { reachable: true, connected: true, latencyMs: 9 } }),
        };
      }),
    );

    const probe = await testWechatMpEndpoint('wechat-mp', 'wechat-mp~wx-a');
    expect(probe.connected).toBe(true);
    expect(calls[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'wechat-mp',
      endpointKey: 'wechat-mp~wx-a',
    });

    await importWechatMpEndpoint('root/wechat-mp', {
      id: 'yaml-mp',
      start: true,
      expectedGeneration: 1,
      expectedRevision: 2,
      confirmMigration: true,
    });
    expect(calls[1]?.body).toMatchObject({
      type: 'plugin.root/wechat-mp.endpoint-import',
      data: { id: 'yaml-mp', start: true, expectedGeneration: 1, expectedRevision: 2, confirmMigration: true },
    });

    await writebackWechatMpEndpoints('root/wechat-mp', {
      ids: ['wx-a'],
      expectedGeneration: 1,
    });
    expect(calls[2]?.body).toMatchObject({
      type: 'plugin.root/wechat-mp.endpoint-writeback',
      data: { ids: ['wx-a'], expectedGeneration: 1 },
    });

    const formValues = {
      ...emptyWechatMpFormValues(),
      id: 'wx-save',
      appId: 'wx123456',
      appSecret: '${WX_SECRET}',
      token: 'tok123',
      encryptMode: 'secure' as const,
      encodingAESKey: aes,
      replyMode: 'passive' as const,
      passiveReplyTimeoutMs: '4200',
    };
    expect(validateWechatMpForm(formValues, 'add', WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(buildWechatMpSaveValues(formValues)).toMatchObject({
      appId: 'wx123456',
      appSecret: '${WX_SECRET}',
      token: 'tok123',
      encryptMode: 'secure',
      encrypt: 'true',
      encodingAESKey: aes,
      replyMode: 'passive',
      passiveReplyTimeoutMs: '4200',
    });
  });

  it('satisfies metadata, Console-scale Tailwind classes, and UI static safety contracts', async () => {
    expect(meta.requiredPermissions).toEqual(['wechat-mp:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en).not.toContain(meta.titleI18n?.en);
    expect(wechatMpConsoleSpec.readPermission).toBe('wechat-mp:read');
    expect(wechatMpConsoleSpec.writePermission).toBe('wechat-mp:write');
    expect(Object.keys(WECHAT_MP_WORKBENCH_MESSAGES.en).sort()).toEqual(
      Object.keys(WECHAT_MP_WORKBENCH_MESSAGES['zh-CN']).sort(),
    );

    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };

    const pageDir = path.resolve(__dirname, '../pages/index');
    expect(fs.existsSync(path.join(pageDir, 'index.ts'))).toBe(false);
    const files = fs.readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/max-w-[2-7]xl/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        expect(classifyClassList(match[1]), `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }
  });

  it('renders soft-card workbench cleanly with empty {}, null, populated multi-account, probe, and English locale', () => {
    for (const emptyProps of [
      { initialStatus: {}, initialWorkbench: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialWorkbench: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderWorkbench(emptyProps);
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).not.toContain('data-slot="bot-rail-item"');
      assertNoNestedButtons(html);
    }

    const populatedHtml = renderWorkbench({
      initialStatus: {
        adapterKey: 'wechat-mp',
        displayName: '微信公众号',
        docsUrl: 'https://zhin.js.org/adapters/wechat-mp',
        canAdd: true,
        canRemove: true,
        configured: [
          { id: 'wx-alpha', instanceId: 'inst-1', values: { appId: 'wxalpha111', path: '/wechat/alpha', encryptMode: 'secure' } },
          { id: 'wx-beta', instanceId: 'inst-2', values: { appId: 'wxbeta222', path: '/wechat/beta', encryptMode: 'plain' } },
        ],
        runtime: {
          adapterId: 'wechat-mp',
          generation: 2,
          revision: 3,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            { instanceId: 'inst-1', canonicalId: 'wechat-mp~wx-alpha', endpointId: 'wx-alpha', desiredEnabled: true, started: true, admitted: true },
            { instanceId: 'inst-2', canonicalId: 'wechat-mp~wx-beta', endpointId: 'wx-beta', desiredEnabled: false, started: false, admitted: true },
          ],
        },
      },
      initialWorkbench: {
        defaults: {
          path: '/wechat/webhook',
          encrypt: false,
          encryptMode: 'plain',
          replyMode: 'passive',
          passiveReplyTimeoutMs: 4500,
        },
        endpoints: [
          {
            id: 'wx-alpha',
            instanceId: 'inst-1',
            desiredEnabled: true,
            started: true,
            open: true,
            stopped: false,
            startPhase: 'ready',
            startAttempt: 1,
            startFailure: null,
            appId: 'wxalpha111',
            path: '/wechat/alpha',
            encrypt: true,
            encryptMode: 'secure',
            replyMode: 'passive',
            passiveReplyTimeoutMs: 4500,
            commandPrefix: '/',
            encodingAESKeyConfigured: true,
            tokenActive: true,
            tokenExpired: false,
          },
          {
            id: 'wx-beta',
            instanceId: 'inst-2',
            desiredEnabled: false,
            started: false,
            open: false,
            stopped: true,
            startPhase: null,
            startAttempt: 0,
            startFailure: null,
            appId: 'wxbeta222',
            path: '/wechat/beta',
            encrypt: false,
            encryptMode: 'plain',
            replyMode: 'customer_service',
            passiveReplyTimeoutMs: 4000,
            commandPrefix: '',
            encodingAESKeyConfigured: false,
            tokenActive: false,
            tokenExpired: true,
          },
        ],
        generatedAt: Date.now(),
      },
      initialEndpoints: {
        endpoints: [
          {
            id: 'wechat-mp~wx-alpha',
            endpoint: { id: 'wechat-mp~wx-alpha', adapter: 'wechat-mp' },
            name: 'wx-alpha',
            adapter: 'wechat-mp',
            connected: true,
            status: 'online',
            messageStats: { sent: 21, received: 54 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'wx-yaml', kind: 'config_only' }],
      },
      initialTestFeedback: {
        'inst-1': {
          accountKey: 'inst-1',
          instanceId: 'inst-1',
          endpointKey: 'wechat-mp~wx-alpha',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 11,
          phase: 'online',
          transportState: 'open',
          message: 'Endpoint 已连接',
          testedAt: Date.now(),
        },
      },
    });

    expect(populatedHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(populatedHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(populatedHtml).not.toContain('data-slot="workbench-hero"');
    expect(populatedHtml).not.toContain('data-slot="pipeline-flow"');
    expect(populatedHtml).not.toContain('data-slot="master-detail-workbench"');
    expect(populatedHtml).not.toContain('data-slot="bot-rail-item"');
    expect(populatedHtml).toContain('role="switch"');
    expect(populatedHtml).toContain('/scope/wechat-mp/wx-alpha');
    expect(populatedHtml).toContain('wxalpha111');
    expect(populatedHtml).toContain('wxbeta222');
    expect(populatedHtml).toContain('11 ms');
    expect(populatedHtml).toContain('Endpoint 已连接');
    expect(populatedHtml).toContain(WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'].migrationConfirmAction);
    assertNoNestedButtons(populatedHtml);

    const enHtml = renderWorkbench(
      {
        localeOverride: 'en',
        initialStatus: {
          adapterKey: 'wechat-mp',
          configured: [{ id: 'wx-en', instanceId: 'inst-en', values: { appId: 'wxen123' } }],
          runtime: {
            adapterId: 'wechat-mp',
            generation: 1,
            revision: 1,
            canManage: true,
            endpoints: [{ instanceId: 'inst-en', canonicalId: 'wechat-mp~wx-en', endpointId: 'wx-en', desiredEnabled: true, started: true }],
          },
        },
        initialWorkbench: {
          endpoints: [
            {
              id: 'wx-en',
              instanceId: 'inst-en',
              desiredEnabled: true,
              started: true,
              open: true,
              stopped: false,
              startPhase: 'ready',
              startAttempt: 1,
              startFailure: null,
              appId: 'wxen123',
              path: '/wechat/en',
              encrypt: true,
              encryptMode: 'compatible',
              replyMode: 'passive',
              passiveReplyTimeoutMs: 4500,
              commandPrefix: '',
              encodingAESKeyConfigured: true,
              tokenActive: true,
              tokenExpired: false,
            },
          ],
        },
      },
      'en',
    );
    expect(enHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(enHtml).toContain(WECHAT_MP_WORKBENCH_MESSAGES.en.shellTitle);
    expect(enHtml).toContain('/wechat/en');
    assertNoNestedButtons(enHtml);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(WechatMpAccountForm, {
          mode: 'edit',
          values: {
            ...emptyWechatMpFormValues(),
            id: 'wx-alpha',
            appId: 'wxalpha111',
            path: '/wechat/alpha',
            encryptMode: 'secure',
          },
          onChange: () => undefined,
          onSubmit: () => undefined,
          submitting: false,
          error: '表单校验提示',
          originalId: 'wx-alpha',
          originalAppId: 'wxalpha111',
          submitLabel: '保存修改',
          idPrefix: 'test-wx',
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('表单校验提示');
    expect(formHtml).toContain('/wechat/alpha');
    assertNoNestedButtons(formHtml);
  });

  it('allows blank secrets on wechat-mp replace while enforcing them on add', () => {
    const base = {
      ...emptyWechatMpFormValues(),
      id: 'wx-renamed',
      appId: 'wx1234567890abcdef',
      appSecret: '',
      token: '',
      encryptMode: 'secure' as const,
      encodingAESKey: '',
    };
    expect(validateWechatMpForm(base, 'add', WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'])).toBe(
      WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'].validationSecretRequired,
    );
    expect(validateWechatMpForm(base, 'replace', WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'])).toBeNull();
    expect(
      validateWechatMpForm(
        { ...base, encodingAESKey: 'too-short' },
        'replace',
        WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'],
      ),
    ).toContain('43');
  });
});

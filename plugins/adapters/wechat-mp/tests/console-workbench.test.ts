import { createTestEventGateway } from '../../test-utils/endpoint.js';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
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
import {
  callPluginRpc,
  generateEncodingAESKey,
  generateVerificationToken,
  normalizeWebhookPathClient,
} from '../pages/index/rpc.js';

(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(__dirname, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
const { renderToString } = consoleUiRequire('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};

const cleanupCallbacks: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const close of cleanupCallbacks.splice(0).reverse()) {
    await close();
  }
});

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

    // Updating non-secret path/replyMode works with CAS revision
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

    // Stale CAS revision triggers conflict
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

    // Rotating appSecret must use endpoint-replace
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

  it('parses RPC responses via res.text() + JSON.parse, handles 401 unauthorized, and generates secure keys', async () => {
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

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ success: true, data: { ok: true } }),
      })),
    );
    await expect(callPluginRpc<{ ok: boolean }>('wechat-mp', 'status', {})).resolves.toEqual({ ok: true });
  });

  it('satisfies metadata and UI static safety contracts', () => {
    expect(meta.requiredPermissions).toEqual(['wechat-mp:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en).not.toContain(meta.titleI18n?.en);
    expect(wechatMpConsoleSpec.readPermission).toBe('wechat-mp:read');
    expect(wechatMpConsoleSpec.writePermission).toBe('wechat-mp:write');

    const pageDir = path.resolve(__dirname, '../pages/index');
    expect(fs.existsSync(path.join(pageDir, 'index.ts'))).toBe(false);
    const files = fs.readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/max-w-[2-7]xl/u);
    }
  });

  it('renders cleanly via React renderToString with empty {}, null, and populated multi-account payloads', () => {
    const emptyHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(WechatMpWorkbenchPage, {
          initialStatus: {},
          initialWorkbench: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('zhin-wxmp-wb');
    expect(emptyHtml).toContain('console-stat-card');

    const nullHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(WechatMpWorkbenchPage, {
          initialStatus: null,
          initialWorkbench: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('zhin-wxmp-wb');

    const populatedHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(WechatMpWorkbenchPage, {
          initialStatus: {
            runtime: {
              generation: 2,
              revision: 3,
              activeEndpoints: 2,
              startedEndpoints: 2,
              endpoints: [],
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
                desiredEnabled: true,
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
          initialDrift: {},
        }),
      ),
    );
    expect(populatedHtml).toContain('/scope/wechat-mp/wx-alpha');
    expect(populatedHtml).toContain('/scope/wechat-mp/wx-beta');
    expect(populatedHtml).toContain('wxalpha111');
    expect(populatedHtml).toContain('wxbeta222');
  });
});

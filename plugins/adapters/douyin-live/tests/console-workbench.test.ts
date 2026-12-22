import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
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
  type EndpointDesiredRecord,
  type EndpointDesiredRepository,
  type EndpointDesiredSnapshot,
} from 'zhin.js/adapter';
import { DouyinLiveAdapter } from '../src/adapter.js';
import { createDouyinLiveConsoleRpc, type DouyinLiveWorkbenchResponse } from '../src/console.js';
import { douyinLiveConsoleSpec } from '../src/console-spec.js';
import DouyinLiveWorkbenchPage, { meta } from '../pages/index/index.js';
import { DOUYIN_LIVE_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import {
  buildDouyinLiveSaveValues,
  callPluginRpc,
  emptyDouyinLiveFormValues,
  extractDouyinWebRid,
  importDouyinLiveEndpoint,
  mergeDouyinLiveRooms,
  normalizeDouyinLiveDrift,
  normalizeDouyinLiveStatus,
  normalizeDouyinLiveWorkbench,
  normalizeEndpointSummaries,
  testDouyinLiveEndpoint,
  writebackDouyinLiveEndpoints,
} from '../pages/index/rpc.js';
import {
  DouyinLiveAccountForm,
  validateDouyinLiveForm,
} from '../pages/index/DouyinLiveAccountForm.js';

(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(__dirname, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'));
const { renderToString } = consoleUiRequire('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/ui/tailwind-classes');

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    React.createElement(
      ConsoleUiI18nProvider,
      { locale },
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(DouyinLiveWorkbenchPage, props),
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
      expect(depth).toBe(0);
      depth += 1;
    }
  }
  expect(depth).toBe(0);
}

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

async function createDouyinLiveFixture(config: Record<string, unknown> = {}) {
  const root = rootPluginId();
  const owner = childPluginId(root, 'douyin-live');
  const source = { sendMode: 'off', maxLength: 50, maxChunks: 2, minSendIntervalSec: 5, endpoints: [], ...config };
  const repository = new InMemoryEndpointRepository();
  const adapter = new DouyinLiveAdapter({} as never);
  const slot = createCapabilitySlot({
    owner,
    feature: adapterFeatureId,
    localName: 'douyin-live',
    source: '/fixture/adapters/douyin-live/index.ts',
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
      [owner, { id: owner, parent: root, instanceKey: String(owner), packageName: '@zhin.js/adapter-douyin-live', packageRoot: '/fixture/douyin-live', children: [] }],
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
  cleanupCallbacks.push(() => store.close(), () => index.stop());

  const rpc = createDouyinLiveConsoleRpc({} as AdapterConsoleResources, () => source);
  const call = (): PluginConsoleRpcCall => ({
    signal: new AbortController().signal,
    runtime: {
      owner,
      generation: 0,
      operator: true,
      project: () => index.forOwner(owner),
    },
  });

  return { rpc, call };
}

describe('douyin-live console workbench', () => {
  it('exposes workbench status, masks cookies, strips signerUrl creds, and enforces CAS + endpoint-replace', async () => {
    const fixture = await createDouyinLiveFixture();
    const call = fixture.call();

    const added = await fixture.rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'dy-room-1',
        start: false,
        expectedGeneration: 0,
        expectedRevision: 1,
        values: {
          roomId: '123456789012',
          cookie: 'ttwid=guest_token; sessionid=dy_cookie_secret_do_not_expose',
          signerUrl: 'https://user:pass@signer.example.com/sign?secret=123',
          sendMode: 'off',
          maxLength: '50',
          maxChunks: '2',
          minSendIntervalSec: '5',
        },
      },
      call,
    ) as { runtime: { generation: number; revision: number } };

    const wb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as DouyinLiveWorkbenchResponse;
    const serialized = JSON.stringify(wb);
    expect(serialized).not.toContain('dy_cookie_secret_do_not_expose');
    expect(serialized).not.toContain('pass@signer.example.com');
    expect(serialized).not.toContain('secret=123');

    expect(wb.endpoints).toHaveLength(1);
    expect(wb.endpoints![0]).toMatchObject({
      id: 'dy-room-1',
      roomId: '123456789012',
      hasCookie: true,
      canSign: true,
      signerHost: null,
      signerUrl: null,
      sendMode: 'off',
    });

    // Updating roomId/signerUrl succeeds via CAS endpoint-update
    const updated = await fixture.rpc.methods.get('endpoint-update')!.handler(
      {
        id: 'dy-room-1',
        expectedGeneration: added.runtime.generation,
        expectedRevision: added.runtime.revision,
        values: {
          roomId: '987654321098',
          signerUrl: 'https://signer2.example.com/sign',
        },
      },
      call,
    ) as { runtime: { generation: number; revision: number } };

    const wbAfterCleanSigner = await fixture.rpc.methods.get('workbench')!.handler({}, call) as DouyinLiveWorkbenchResponse;
    expect(wbAfterCleanSigner.endpoints![0]).toMatchObject({
      signerHost: 'signer2.example.com',
      signerUrl: 'https://signer2.example.com/sign',
    });

    // Replacing cookie triggers endpoint-replace cleanly
    const statusBefore = await fixture.rpc.methods.get('status')!.handler({}, call) as {
      runtime: { endpoints: Array<{ id: string; instanceId: string }> };
    };
    await fixture.rpc.methods.get('endpoint-replace')!.handler(
      {
        instanceId: statusBefore.runtime.endpoints[0]!.instanceId,
        id: 'dy-room-1',
        expectedGeneration: updated.runtime.generation,
        expectedRevision: updated.runtime.revision,
        values: {
          roomId: '987654321098',
          cookie: 'ttwid=new_ttwid_do_not_expose',
          sendMode: 'off',
        },
      },
      call,
    );

    const wbAfterReplace = await fixture.rpc.methods.get('workbench')!.handler({}, call) as DouyinLiveWorkbenchResponse;
    expect(wbAfterReplace.endpoints![0]).toMatchObject({
      id: 'dy-room-1',
      roomId: '987654321098',
      hasCookie: true,
    });
    expect(JSON.stringify(wbAfterReplace)).not.toContain('new_ttwid_do_not_expose');

    // CAS mismatch raises conflict
    await expect(
      fixture.rpc.methods.get('endpoint-update')!.handler(
        {
          id: 'dy-room-1',
          expectedGeneration: updated.runtime.generation,
          expectedRevision: updated.runtime.revision,
          values: { sendMode: 'off' },
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('extracts web_rid from URLs and handles RPC res.text() + 401 unauthorized', async () => {
    expect(extractDouyinWebRid('https://live.douyin.com/123456789012?enter_from_merge=link')).toBe('123456789012');
    expect(extractDouyinWebRid(' 777888999 ')).toBe('777888999');

    const storage = new Map<string, string>([['zhin_api_token', 'tok_dy']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { location: { origin: 'https://bot.example.com' }, dispatchEvent });
    vi.stubGlobal('CustomEvent', class CustomEvent {
      constructor(readonly type: string) {}
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ success: false, message: 'Unauthorized' }),
      })),
    );
    await expect(callPluginRpc('douyin-live', 'status', {})).rejects.toMatchObject({
      status: 401,
      message: 'Unauthorized',
    });
    expect(storage.has('zhin_api_token')).toBe(false);
    expect(dispatchEvent).toHaveBeenCalled();
  });

  it('calls endpoint.test, endpoint-drift RPCs and merges normalizers defensively', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: { body?: string }) => {
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        requests.push({ url: String(input), body });
        if (body.type === 'endpoint.test') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                success: true,
                data: {
                  adapter: 'douyin-live',
                  endpointKey: 'douyin-live~dy-1',
                  reachable: true,
                  connected: true,
                  status: 'online',
                  transportState: 'open',
                  phase: 'ready',
                  latencyMs: 18,
                  message: 'Endpoint 已连接',
                },
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, data: { ok: true } }),
        };
      }),
    );

    const probe = await testDouyinLiveEndpoint('douyin-live', 'douyin-live~dy-1');
    expect(probe.connected).toBe(true);
    expect(probe.latencyMs).toBe(18);
    expect(requests[0]?.url).toBe('/api/console/request');
    expect(requests[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'douyin-live',
      endpointKey: 'douyin-live~dy-1',
    });

    await importDouyinLiveEndpoint('root/douyin-live', {
      id: 'dy-yaml',
      start: false,
      expectedGeneration: 1,
      expectedRevision: 2,
    });
    await writebackDouyinLiveEndpoints('root/douyin-live', {
      ids: ['dy-1'],
      expectedGeneration: 1,
    });
    expect(requests[1]?.url).toBe('/api/console/request');
    expect(requests[1]?.body).toMatchObject({
      type: 'plugin.root/douyin-live.endpoint-import',
      data: { id: 'dy-yaml', start: false, expectedGeneration: 1, expectedRevision: 2 },
    });
    expect(requests[2]?.body).toMatchObject({
      type: 'plugin.root/douyin-live.endpoint-writeback',
      data: { ids: ['dy-1'], expectedGeneration: 1 },
    });

    const drift = normalizeDouyinLiveDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [
        { id: 'dy-console-only', kind: 'snapshot_only', origin: 'console', fields: [] },
        { id: 'dy-yaml', kind: 'config_only', fields: [{ path: 'roomId' }] },
      ],
    });
    expect(drift.hasDivergence).toBe(true);
    expect(drift.entries.find((e) => e.id === 'dy-yaml')?.fields).toEqual(['roomId']);

    const status = normalizeDouyinLiveStatus({
      adapterKey: 'douyin-live',
      configured: [{ id: 'dy-1', instanceId: 'inst-d1', values: { roomId: '123456789012' } }],
      runtime: {
        adapterId: 'douyin-live',
        generation: 1,
        revision: 2,
        canManage: true,
        endpoints: [
          {
            instanceId: 'inst-d1',
            canonicalId: 'douyin-live~dy-1',
            endpointId: 'dy-1',
            desiredEnabled: true,
            started: true,
          },
        ],
      },
    });
    const wb = normalizeDouyinLiveWorkbench({
      endpoints: [
        {
          id: 'dy-1',
          instanceId: 'inst-d1',
          desiredEnabled: true,
          started: true,
          open: true,
          stopped: false,
          startPhase: 'ready',
          startAttempt: 1,
          startFailure: null,
          roomId: '123456789012',
          internalRoomId: '7400000000000000002',
          hasCookie: true,
          hasTtwid: true,
          canSign: true,
          signerUrl: 'https://signer.example.com/sign',
          signerHost: 'signer.example.com',
          sendMode: 'off',
          maxLength: 50,
          maxChunks: 2,
          minSendIntervalSec: 5,
          commandPrefix: '/',
        },
      ],
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          id: 'douyin-live~dy-1',
          name: 'dy-1',
          adapter: 'douyin-live',
          connected: true,
          status: 'online',
          messageStats: { sent: 0, received: 256 },
        },
      ],
    });
    const merged = mergeDouyinLiveRooms(status, wb, summaries);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.canonicalId).toBe('douyin-live~dy-1');
    expect(merged[0]?.summary?.messageStats).toEqual({ sent: 0, received: 256 });

    const payload = buildDouyinLiveSaveValues({
      ...emptyDouyinLiveFormValues(),
      id: 'dy-1',
      roomId: 'https://live.douyin.com/123456789012',
      cookie: 'ttwid=guest123;',
      signerUrl: 'https://signer.example.com/sign',
      sendMode: 'off',
      maxLength: '60',
      maxChunks: '3',
      minSendIntervalSec: '8',
    });
    expect(payload.roomId).toBe('123456789012');
    expect(payload.cookie).toBe('ttwid=guest123;');
    expect(payload.signerUrl).toBe('https://signer.example.com/sign');
    expect(
      validateDouyinLiveForm(emptyDouyinLiveFormValues(), DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN']),
    ).toBe(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'].validationIdRequired);
    expect(
      validateDouyinLiveForm(
        { ...emptyDouyinLiveFormValues(), id: 'dy-1', roomId: 'bad-id' },
        DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'],
      ),
    ).toBe(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'].validationRoomIdRequired);
    expect(
      validateDouyinLiveForm(
        { ...emptyDouyinLiveFormValues(), id: 'dy-1', roomId: '123456', signerUrl: 'ftp://invalid' },
        DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'],
      ),
    ).toBe(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'].validationSignerUrlInvalid);
  });

  it('satisfies metadata, package.json, and UI static safety contracts', async () => {
    expect(meta.requiredPermissions).toEqual(['douyin-live:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en).not.toContain(meta.titleI18n?.en);
    expect(douyinLiveConsoleSpec.readPermission).toBe('douyin-live:read');
    expect(douyinLiveConsoleSpec.writePermission).toBe('douyin-live:write');

    expect(Object.keys(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN']).sort()).toEqual(
      Object.keys(DOUYIN_LIVE_WORKBENCH_MESSAGES.en).sort(),
    );

    const pkgPath = path.resolve(__dirname, '../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      files: string[];
      dependencies: Record<string, string>;
      zhin: { features: Array<{ package: string; feature?: string }> };
    };
    expect(pkg.files).toContain('pages');
    expect(pkg.dependencies['@zhin.js/console']).toBeDefined();
    expect(pkg.zhin.features.some((f) => f.package === '@zhin.js/console' && f.feature === 'page')).toBe(true);

    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (raw: string) => unknown[];
    };
    const classLiteralRe = /\bclassName="([^"]+)"/gu;

    const pageDir = path.resolve(__dirname, '../pages/index');
    expect(fs.existsSync(path.join(pageDir, 'index.ts'))).toBe(false);
    const files = fs.readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog|style)\b/u);
      expect(content).not.toMatch(/max-w-[2-7]xl/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        expect(classifyClassList(match[1]), `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }
  });

  it('renders soft-card AdapterWorkbenchShell cleanly with empty {}, null, populated multi-room, probe, and English locale', () => {
    for (const emptyProps of [
      { initialStatus: {}, initialWorkbench: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialWorkbench: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderWorkbench(emptyProps);
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-workbench-topbar"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).not.toContain('data-slot="bot-rail-item"');
      assertNoNestedButtons(html);
    }

    const populatedHtml = renderWorkbench({
      initialStatus: {
        adapterKey: 'douyin-live',
        displayName: '抖音直播弹幕',
        docsUrl: 'https://zhin.js.org/adapters/douyin-live',
        canAdd: true,
        canRemove: true,
        configured: [
          { id: 'dy-1', instanceId: 'inst-d1', values: { roomId: '123456789012', sendMode: 'direct' } },
          { id: 'dy-2', instanceId: 'inst-d2', values: { roomId: '987654321098', sendMode: 'off' } },
        ],
        runtime: {
          adapterId: 'douyin-live',
          generation: 1,
          revision: 2,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            {
              instanceId: 'inst-d1',
              canonicalId: 'douyin-live~dy-1',
              endpointId: 'dy-1',
              desiredEnabled: true,
              started: true,
            },
            {
              instanceId: 'inst-d2',
              canonicalId: 'douyin-live~dy-2',
              endpointId: 'dy-2',
              desiredEnabled: false,
              started: false,
            },
          ],
        },
      },
      initialWorkbench: {
        defaults: {
          sendMode: 'off',
          maxLength: 50,
          maxChunks: 2,
          minSendIntervalSec: 5,
          signerUrl: null,
        },
        endpoints: [
          {
            id: 'dy-1',
            instanceId: 'inst-d1',
            desiredEnabled: true,
            started: true,
            open: true,
            stopped: false,
            startPhase: 'ready',
            startAttempt: 1,
            startFailure: null,
            roomId: '123456789012',
            internalRoomId: '7400000000000000002',
            hasCookie: true,
            hasTtwid: true,
            canSign: true,
            signerUrl: 'https://signer.example.com/sign',
            signerHost: 'signer.example.com',
            sendMode: 'direct',
            maxLength: 50,
            maxChunks: 2,
            minSendIntervalSec: 5,
            commandPrefix: '/',
          },
          {
            id: 'dy-2',
            instanceId: 'inst-d2',
            desiredEnabled: false,
            started: false,
            open: false,
            stopped: true,
            startPhase: null,
            startAttempt: 0,
            startFailure: null,
            roomId: '987654321098',
            internalRoomId: null,
            hasCookie: false,
            hasTtwid: false,
            canSign: false,
            signerUrl: null,
            signerHost: null,
            sendMode: 'off',
            maxLength: 50,
            maxChunks: 2,
            minSendIntervalSec: 5,
            commandPrefix: '',
          },
        ],
        generatedAt: Date.now(),
      },
      initialEndpoints: {
        endpoints: [
          {
            id: 'douyin-live~dy-1',
            adapter: 'douyin-live',
            connected: true,
            status: 'online',
            messageStats: { sent: 0, received: 512 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'dy-yaml', kind: 'config_only' }],
      },
      initialTestFeedback: {
        'inst-d1': {
          accountKey: 'inst-d1',
          instanceId: 'inst-d1',
          endpointKey: 'douyin-live~dy-1',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 18,
          phase: 'online',
          transportState: 'open',
          message: 'Endpoint 已连接',
          testedAt: Date.now(),
        },
      },
    });
    expect(populatedHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(populatedHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(populatedHtml).not.toContain('data-slot="bot-rail-item"');
    expect(populatedHtml).toContain('role="switch"');
    expect(populatedHtml).toContain('/scope/douyin-live/dy-1');
    expect(populatedHtml).toContain('7400000000000000002');
    expect(populatedHtml).toContain('signer.example.com');
    expect(populatedHtml).toContain('18 ms');
    expect(populatedHtml).toContain('Endpoint 已连接');
    expect(populatedHtml).toContain('not_implemented');
    expect(populatedHtml).toContain(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'].migrationConfirmAction);
    expect(populatedHtml).toContain(DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN'].driftWritebackBtn);
    assertNoNestedButtons(populatedHtml);

    const enHtml = renderWorkbench(
      {
        localeOverride: 'en',
        initialStatus: {
          adapterKey: 'douyin-live',
          configured: [{ id: 'dy-en', instanceId: 'inst-den', values: { roomId: '123456789012' } }],
          runtime: {
            adapterId: 'douyin-live',
            generation: 1,
            revision: 1,
            canManage: true,
            endpoints: [
              {
                instanceId: 'inst-den',
                canonicalId: 'douyin-live~dy-en',
                endpointId: 'dy-en',
                desiredEnabled: true,
                started: true,
              },
            ],
          },
        },
        initialWorkbench: {
          endpoints: [
            {
              id: 'dy-en',
              instanceId: 'inst-den',
              desiredEnabled: true,
              started: true,
              open: true,
              stopped: false,
              startPhase: 'ready',
              startAttempt: 1,
              startFailure: null,
              roomId: '123456789012',
              internalRoomId: '7400000000000000002',
              hasCookie: true,
              hasTtwid: true,
              canSign: true,
              signerUrl: 'https://signer.example.com/sign',
              signerHost: 'signer.example.com',
              sendMode: 'off',
              maxLength: 50,
              maxChunks: 2,
              minSendIntervalSec: 5,
              commandPrefix: '',
            },
          ],
        },
      },
      'en',
    );
    expect(enHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(enHtml).toContain('data-slot="adapter-account-card"');
    expect(enHtml).toContain(DOUYIN_LIVE_WORKBENCH_MESSAGES.en.heroTitle);
    expect(enHtml.replace(/&amp;/gu, '&')).toContain(DOUYIN_LIVE_WORKBENCH_MESSAGES.en.stageTabRuntime);
    expect(enHtml).toContain('7400000000000000002');
    assertNoNestedButtons(enHtml);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(DouyinLiveAccountForm, {
          mode: 'edit',
          values: {
            ...emptyDouyinLiveFormValues(),
            id: 'dy-1',
            roomId: '123456789012',
            sendMode: 'off',
          },
          onChange: () => undefined,
          onSubmit: () => undefined,
          submitting: false,
          error: 'web_rid 格式不正确',
          originalId: 'dy-1',
          submitLabel: '保存修改',
          idPrefix: 'test-dy',
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('web_rid 格式不正确');
    expect(formHtml).toContain('123456789012');
    assertNoNestedButtons(formHtml);
  });
});

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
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
import { BilibiliLiveAdapter } from '../src/adapter.js';
import { createBilibiliLiveConsoleRpc, type BilibiliLiveWorkbenchResponse } from '../src/console.js';
import { bilibiliLiveConsoleSpec } from '../src/console-spec.js';
import BilibiliLiveWorkbenchPage, { meta } from '../pages/index/index.js';
import { BILIBILI_LIVE_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import {
  buildBilibiliLiveSaveValues,
  callPluginRpc,
  emptyBilibiliLiveFormValues,
  extractBilibiliCookieParts,
  extractRoomIdInput,
  importBilibiliLiveEndpoint,
  mergeBilibiliLiveRooms,
  normalizeBilibiliLiveDrift,
  normalizeBilibiliLiveStatus,
  normalizeBilibiliLiveWorkbench,
  normalizeEndpointSummaries,
  testBilibiliLiveEndpoint,
  writebackBilibiliLiveEndpoints,
} from '../pages/index/rpc.js';
import {
  BilibiliLiveAccountForm,
  validateBilibiliLiveForm,
} from '../pages/index/BilibiliLiveAccountForm.js';

(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(__dirname, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
const { renderToString } = consoleUiRequire('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/console-ui/tailwind-classes');

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    React.createElement(
      ConsoleUiI18nProvider,
      { locale },
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(BilibiliLiveWorkbenchPage, props),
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

async function createBilibiliLiveFixture(config: Record<string, unknown> = {}) {
  const root = rootPluginId();
  const owner = childPluginId(root, 'bilibili-live');
  const source = { sendMode: 'direct', maxLength: 20, maxChunks: 2, minSendIntervalSec: 5, endpoints: [], ...config };
  const repository = new InMemoryEndpointRepository();
  const adapter = new BilibiliLiveAdapter({} as never);
  const slot = createCapabilitySlot({
    owner,
    feature: adapterFeatureId,
    localName: 'bilibili-live',
    source: '/fixture/adapters/bilibili-live/index.ts',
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
      [owner, { id: owner, parent: root, instanceKey: String(owner), packageName: '@zhin.js/adapter-bilibili-live', packageRoot: '/fixture/bilibili-live', children: [] }],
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

  const rpc = createBilibiliLiveConsoleRpc({} as AdapterConsoleResources, () => source);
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

describe('bilibili-live console workbench', () => {
  it('masks cookies in workbench output and enforces CAS updates', async () => {
    const fixture = await createBilibiliLiveFixture();
    const call = fixture.call();

    const added = await fixture.rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'bili-room-1',
        start: false,
        expectedGeneration: 0,
        expectedRevision: 1,
        values: {
          roomId: '21452505',
          sessdata: 'bili_sessdata_secret_do_not_expose',
          biliJct: 'bili_jct_secret_do_not_expose',
          buvid3: 'bili_buvid3_secret_do_not_expose',
          sendMode: 'direct',
          maxLength: '30',
          maxChunks: '3',
          minSendIntervalSec: '4',
        },
      },
      call,
    ) as { runtime: { generation: number; revision: number } };

    const wb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as BilibiliLiveWorkbenchResponse;
    const serialized = JSON.stringify(wb);
    expect(serialized).not.toContain('bili_sessdata_secret_do_not_expose');
    expect(serialized).not.toContain('bili_jct_secret_do_not_expose');
    expect(serialized).not.toContain('bili_buvid3_secret_do_not_expose');

    expect(wb.endpoints).toHaveLength(1);
    expect(wb.endpoints![0]).toMatchObject({
      id: 'bili-room-1',
      roomId: '21452505',
      canWrite: true,
      hasSessdata: true,
      hasBiliJct: true,
      hasBuvid3: true,
      sendMode: 'direct',
      maxLength: 30,
      maxChunks: 3,
      minSendIntervalSec: 4,
    });

    await fixture.rpc.methods.get('endpoint-update')!.handler(
      {
        id: 'bili-room-1',
        expectedGeneration: added.runtime.generation,
        expectedRevision: added.runtime.revision,
        values: {
          sendMode: 'off',
          maxLength: '25',
        },
      },
      call,
    );

    const wbAfter = await fixture.rpc.methods.get('workbench')!.handler({}, call) as BilibiliLiveWorkbenchResponse;
    expect(wbAfter.endpoints![0]).toMatchObject({
      sendMode: 'off',
      maxLength: 25,
    });

    await expect(
      fixture.rpc.methods.get('endpoint-update')!.handler(
        {
          id: 'bili-room-1',
          expectedGeneration: added.runtime.generation,
          expectedRevision: added.runtime.revision,
          values: { maxLength: '20' },
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('extracts room IDs and cookie fields and handles RPC text/401 safely', async () => {
    expect(extractRoomIdInput('https://live.bilibili.com/21452505?from=search')).toBe('21452505');
    expect(extractRoomIdInput(' 777666 ')).toBe('777666');
    expect(
      extractBilibiliCookieParts('foo=bar; SESSDATA=sec123; bili_jct=csrf456; buvid3=dev789;'),
    ).toEqual({
      sessdata: 'sec123',
      biliJct: 'csrf456',
      buvid3: 'dev789',
    });

    const storage = new Map<string, string>([['zhin_api_token', 'tok_bili']]);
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
        text: async () => 'non-json-body',
      })),
    );
    await expect(callPluginRpc('bilibili-live', 'workbench', {})).rejects.toMatchObject({
      status: 401,
      message: 'HTTP 401',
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
                  adapter: 'bilibili-live',
                  endpointKey: 'bilibili-live~bili-1',
                  reachable: true,
                  connected: true,
                  status: 'online',
                  transportState: 'open',
                  phase: 'ready',
                  latencyMs: 14,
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

    const probe = await testBilibiliLiveEndpoint('bilibili-live', 'bilibili-live~bili-1');
    expect(probe.connected).toBe(true);
    expect(probe.latencyMs).toBe(14);
    expect(requests[0]?.url).toBe('/api/console/request');
    expect(requests[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'bilibili-live',
      endpointKey: 'bilibili-live~bili-1',
    });

    await importBilibiliLiveEndpoint('root/bilibili-live', {
      id: 'bili-yaml',
      start: false,
      expectedGeneration: 1,
      expectedRevision: 2,
    });
    await writebackBilibiliLiveEndpoints('root/bilibili-live', {
      ids: ['bili-1'],
      expectedGeneration: 1,
    });
    expect(requests[1]?.url).toBe('/api/console/request');
    expect(requests[1]?.body).toMatchObject({
      type: 'plugin.root/bilibili-live.endpoint-import',
      data: { id: 'bili-yaml', start: false, expectedGeneration: 1, expectedRevision: 2 },
    });
    expect(requests[2]?.body).toMatchObject({
      type: 'plugin.root/bilibili-live.endpoint-writeback',
      data: { ids: ['bili-1'], expectedGeneration: 1 },
    });

    const drift = normalizeBilibiliLiveDrift({
      authority: 'snapshot',
      canImport: true,
      canWriteback: true,
      entries: [
        { id: 'bili-console-only', kind: 'snapshot_only', origin: 'console', fields: [] },
        { id: 'bili-yaml', kind: 'config_only', fields: [{ path: 'roomId' }] },
      ],
    });
    expect(drift.hasDivergence).toBe(true);
    expect(drift.entries.find((e) => e.id === 'bili-yaml')?.fields).toEqual(['roomId']);

    const status = normalizeBilibiliLiveStatus({
      adapterKey: 'bilibili-live',
      configured: [{ id: 'bili-1', instanceId: 'inst-b1', values: { roomId: '214' } }],
      runtime: {
        adapterId: 'bilibili-live',
        generation: 1,
        revision: 2,
        canManage: true,
        endpoints: [
          {
            instanceId: 'inst-b1',
            canonicalId: 'bilibili-live~bili-1',
            endpointId: 'bili-1',
            desiredEnabled: true,
            started: true,
          },
        ],
      },
    });
    const wb = normalizeBilibiliLiveWorkbench({
      endpoints: [
        {
          id: 'bili-1',
          instanceId: 'inst-b1',
          desiredEnabled: true,
          started: true,
          open: true,
          stopped: false,
          startPhase: 'ready',
          startAttempt: 1,
          startFailure: null,
          roomId: '214',
          resolvedRoomId: '21452505',
          selfUid: '10086',
          selfNickname: 'StreamerBot',
          selfAvatar: null,
          canWrite: true,
          hasSessdata: true,
          hasBiliJct: true,
          hasBuvid3: false,
          sendMode: 'direct',
          maxLength: 20,
          maxChunks: 2,
          minSendIntervalSec: 5,
          commandPrefix: '/',
          apiBaseUrl: 'https://api.bilibili.com',
          liveApiBaseUrl: 'https://api.live.bilibili.com',
          circuitBreaker: null,
        },
      ],
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          id: 'bilibili-live~bili-1',
          name: 'bili-1',
          adapter: 'bilibili-live',
          connected: true,
          status: 'online',
          messageStats: { sent: 9, received: 42 },
        },
      ],
    });
    const merged = mergeBilibiliLiveRooms(status, wb, summaries);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.canonicalId).toBe('bilibili-live~bili-1');
    expect(merged[0]?.summary?.messageStats).toEqual({ sent: 9, received: 42 });

    const payload = buildBilibiliLiveSaveValues({
      ...emptyBilibiliLiveFormValues(),
      id: 'bili-1',
      roomId: 'https://live.bilibili.com/214',
      sessdata: 's_123',
      biliJct: 'j_456',
      sendMode: 'direct',
      maxLength: '30',
      maxChunks: '3',
      minSendIntervalSec: '6',
    });
    expect(payload.roomId).toBe('214');
    expect(payload.sessdata).toBe('s_123');
    expect(payload.biliJct).toBe('j_456');
    expect(
      validateBilibiliLiveForm(emptyBilibiliLiveFormValues(), BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN']),
    ).toBe(BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN'].validationIdRequired);
    expect(
      validateBilibiliLiveForm(
        { ...emptyBilibiliLiveFormValues(), id: 'b1', roomId: 'abc' },
        BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN'],
      ),
    ).toBe(BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN'].validationRoomIdRequired);
  });

  it('satisfies metadata and UI static safety contracts', async () => {
    expect(meta.requiredPermissions).toEqual(['bilibili-live:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en).not.toContain(meta.titleI18n?.en);
    expect(bilibiliLiveConsoleSpec.readPermission).toBe('bilibili-live:read');
    expect(bilibiliLiveConsoleSpec.writePermission).toBe('bilibili-live:write');

    expect(Object.keys(BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN']).sort()).toEqual(
      Object.keys(BILIBILI_LIVE_WORKBENCH_MESSAGES.en).sort(),
    );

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
        adapterKey: 'bilibili-live',
        displayName: 'B 站直播间',
        docsUrl: 'https://zhin.js.org/adapters/bilibili-live',
        canAdd: true,
        canRemove: true,
        configured: [
          { id: 'bili-1', instanceId: 'inst-b1', values: { roomId: '214', sendMode: 'direct' } },
          { id: 'bili-2', instanceId: 'inst-b2', values: { roomId: '998877', sendMode: 'off' } },
        ],
        runtime: {
          adapterId: 'bilibili-live',
          generation: 1,
          revision: 2,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            {
              instanceId: 'inst-b1',
              canonicalId: 'bilibili-live~bili-1',
              endpointId: 'bili-1',
              desiredEnabled: true,
              started: true,
            },
            {
              instanceId: 'inst-b2',
              canonicalId: 'bilibili-live~bili-2',
              endpointId: 'bili-2',
              desiredEnabled: false,
              started: false,
            },
          ],
        },
      },
      initialWorkbench: {
        defaults: {
          sendMode: 'direct',
          maxLength: 20,
          maxChunks: 2,
          minSendIntervalSec: 5,
        },
        endpoints: [
          {
            id: 'bili-1',
            instanceId: 'inst-b1',
            desiredEnabled: true,
            started: true,
            open: true,
            stopped: false,
            startPhase: 'ready',
            startAttempt: 1,
            startFailure: null,
            roomId: '214',
            resolvedRoomId: '21452505',
            selfUid: '10086',
            selfNickname: 'StreamerBot',
            selfAvatar: null,
            canWrite: true,
            hasSessdata: true,
            hasBiliJct: true,
            hasBuvid3: false,
            sendMode: 'direct',
            maxLength: 20,
            maxChunks: 2,
            minSendIntervalSec: 5,
            commandPrefix: '/',
            apiBaseUrl: 'https://api.bilibili.com',
            liveApiBaseUrl: 'https://api.live.bilibili.com',
            circuitBreaker: {
              code: 10030,
              message: '发送频率过高，触发熔断',
            },
          },
          {
            id: 'bili-2',
            instanceId: 'inst-b2',
            desiredEnabled: false,
            started: false,
            open: false,
            stopped: true,
            startPhase: null,
            startAttempt: 0,
            startFailure: null,
            roomId: '998877',
            resolvedRoomId: null,
            selfUid: null,
            selfNickname: null,
            selfAvatar: null,
            canWrite: false,
            hasSessdata: false,
            hasBiliJct: false,
            hasBuvid3: false,
            sendMode: 'off',
            maxLength: 20,
            maxChunks: 2,
            minSendIntervalSec: 5,
            commandPrefix: '',
            apiBaseUrl: 'https://api.bilibili.com',
            liveApiBaseUrl: 'https://api.live.bilibili.com',
            circuitBreaker: null,
          },
        ],
        generatedAt: Date.now(),
      },
      initialEndpoints: {
        endpoints: [
          {
            id: 'bilibili-live~bili-1',
            adapter: 'bilibili-live',
            connected: true,
            status: 'online',
            messageStats: { sent: 12, received: 148 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'bili-yaml', kind: 'config_only' }],
      },
      initialTestFeedback: {
        'inst-b1': {
          accountKey: 'inst-b1',
          instanceId: 'inst-b1',
          endpointKey: 'bilibili-live~bili-1',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 14,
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
    expect(populatedHtml).toContain('/scope/bilibili-live/bili-1');
    expect(populatedHtml).toContain('21452505');
    expect(populatedHtml).toContain('10030');
    expect(populatedHtml).toContain('14 ms');
    expect(populatedHtml).toContain('Endpoint 已连接');
    expect(populatedHtml).toContain(BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN'].migrationConfirmAction);
    expect(populatedHtml).toContain(BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN'].driftWritebackBtn);
    assertNoNestedButtons(populatedHtml);

    const enHtml = renderWorkbench(
      {
        localeOverride: 'en',
        initialStatus: {
          adapterKey: 'bilibili-live',
          configured: [{ id: 'bili-en', instanceId: 'inst-ben', values: { roomId: '214' } }],
          runtime: {
            adapterId: 'bilibili-live',
            generation: 1,
            revision: 1,
            canManage: true,
            endpoints: [
              {
                instanceId: 'inst-ben',
                canonicalId: 'bilibili-live~bili-en',
                endpointId: 'bili-en',
                desiredEnabled: true,
                started: true,
              },
            ],
          },
        },
        initialWorkbench: {
          endpoints: [
            {
              id: 'bili-en',
              instanceId: 'inst-ben',
              desiredEnabled: true,
              started: true,
              open: true,
              stopped: false,
              startPhase: 'ready',
              startAttempt: 1,
              startFailure: null,
              roomId: '214',
              resolvedRoomId: '21452505',
              selfUid: '10086',
              selfNickname: 'StreamerEn',
              selfAvatar: null,
              canWrite: true,
              hasSessdata: true,
              hasBiliJct: true,
              hasBuvid3: false,
              sendMode: 'direct',
              maxLength: 20,
              maxChunks: 2,
              minSendIntervalSec: 5,
              commandPrefix: '',
              apiBaseUrl: 'https://api.bilibili.com',
              liveApiBaseUrl: 'https://api.live.bilibili.com',
              circuitBreaker: null,
            },
          ],
        },
      },
      'en',
    );
    expect(enHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(enHtml).toContain('data-slot="adapter-account-card"');
    expect(enHtml).toContain(BILIBILI_LIVE_WORKBENCH_MESSAGES.en.heroTitle);
    expect(enHtml.replace(/&amp;/gu, '&')).toContain(BILIBILI_LIVE_WORKBENCH_MESSAGES.en.stageTabRuntime);
    expect(enHtml).toContain('21452505');
    assertNoNestedButtons(enHtml);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(BilibiliLiveAccountForm, {
          mode: 'edit',
          values: {
            ...emptyBilibiliLiveFormValues(),
            id: 'bili-1',
            roomId: '214',
            sendMode: 'direct',
          },
          onChange: () => undefined,
          onSubmit: () => undefined,
          submitting: false,
          error: '房间号格式不正确',
          originalId: 'bili-1',
          submitLabel: '保存修改',
          idPrefix: 'test-bili',
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('房间号格式不正确');
    expect(formHtml).toContain('214');
    assertNoNestedButtons(formHtml);
  });
});

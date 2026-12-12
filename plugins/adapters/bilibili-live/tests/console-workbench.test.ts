import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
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
import {
  callPluginRpc,
  extractBilibiliCookieParts,
  extractRoomIdInput,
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

  it('satisfies metadata and UI static safety contracts', () => {
    expect(meta.requiredPermissions).toEqual(['bilibili-live:read']);
    expect((meta as unknown as Record<string, unknown>).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en).not.toContain(meta.titleI18n?.en);
    expect(bilibiliLiveConsoleSpec.readPermission).toBe('bilibili-live:read');
    expect(bilibiliLiveConsoleSpec.writePermission).toBe('bilibili-live:write');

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

  it('renders cleanly via React renderToString with empty {}, null, and populated multi-room payloads', () => {
    const emptyHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(BilibiliLiveWorkbenchPage, {
          initialStatus: {},
          initialWorkbench: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('zhin-blive-wb');
    expect(emptyHtml).toContain('console-stat-card');

    const nullHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(BilibiliLiveWorkbenchPage, {
          initialStatus: null,
          initialWorkbench: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('zhin-blive-wb');

    const populatedHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(BilibiliLiveWorkbenchPage, {
          initialStatus: {
            runtime: {
              generation: 1,
              revision: 2,
              activeEndpoints: 1,
              startedEndpoints: 1,
              endpoints: [],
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
                circuitBreaker: null,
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
          initialDrift: {},
        }),
      ),
    );
    expect(populatedHtml).toContain('/scope/bilibili-live/bili-1');
    expect(populatedHtml).toContain('/scope/bilibili-live/bili-2');
    expect(populatedHtml).toContain('21452505');
  });
});

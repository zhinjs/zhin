import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import DingtalkWorkbenchPage, { meta as dingtalkPageMeta } from '../pages/index/index.js';
import { DingtalkAccountForm, validateDingtalkForm } from '../pages/index/DingtalkAccountForm.js';
import { DINGTALK_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import {
  buildAccountViews,
  emptyDingtalkFormValues,
  importDingtalkEndpoint,
  normalizeDingtalkDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  prefillDingtalkForm,
  testDingtalkEndpoint,
  writebackDingtalkEndpoints,
} from '../pages/index/workbench.js';
import {
  SnapshotStore,
  createCapabilitySlot,
  featureId,
  rootPluginId,
  type PluginConsoleRpcCall,
  type RuntimeSnapshot,
  type TokenId,
} from 'zhin.js';
import {
  AdapterIndex,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
} from 'zhin.js/adapter';
import { createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { DingTalkAdapter } from '../src/adapter.js';
import { createDingtalkConsoleRpc } from '../src/console.js';
import { dingtalkConsoleSpec } from '../src/console-spec.js';
import { resolveDingTalkConfig } from '../src/protocol.js';

describe('dingtalk console workbench backend & contracts', () => {
  it('declares complete DingTalk configuration fields in console-spec and handles empty optional resets in protocol', () => {
    const keys = dingtalkConsoleSpec.fields.map((f) => f.key);
    expect(keys).toEqual([
      'appKey',
      'appSecret',
      'robotCode',
      'mode',
      'webhookPath',
      'apiBaseUrl',
      'cardTemplateId',
      'cardButtonCount',
    ]);

    const resolved = resolveDingTalkConfig({
      id: 'bot-1',
      appKey: 'ding-key',
      appSecret: 'ding-secret',
      mode: 'stream',
      webhookPath: 'custom-hook',
      apiBaseUrl: '   ',
      cardTemplateId: '   ',
    });
    expect(resolved.mode).toBe('stream');
    expect(resolved.webhookPath).toBe('/custom-hook');
    expect(resolved.apiBaseUrl).toBe('https://oapi.dingtalk.com');
    expect(resolved.cardTemplateId).toBeUndefined();
    expect(resolved.cardButtonCount).toBe(2);
  });

  it('supports createDingtalkConsoleRpc status, stream/webhook mode updates, commandPrefix clearing, and CAS revision', async () => {
    const root = rootPluginId();
    const repository = new MemoryDesiredRepository();
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok', access_token: 'tok', expires_in: 7200 }),
      json: async () => ({ errcode: 0, errmsg: 'ok', access_token: 'tok', expires_in: 7200 }),
    });
    const slot = createCapabilitySlot({
      owner: root,
      feature: featureId('zhin.adapter'),
      localName: 'dingtalk',
      source: '/fixture/adapters/dingtalk/index.ts',
      definition: defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: (context) => new DingTalkAdapter(context, { fetch: mockFetch }),
      }),
    });
    const snapshot: RuntimeSnapshot = {
      generation: 1,
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-dingtalk', packageRoot: '/fixture', children: [] }]]),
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

    const rpc = createDingtalkConsoleRpc({ has: () => false, use: () => { throw new Error('unused'); } }, () => ({}));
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
      expect(initial.runtime.mutableFields).toEqual(
        expect.arrayContaining([
          'appSecret',
          'mode',
          'webhookPath',
          'apiBaseUrl',
          'cardTemplateId',
          'cardButtonCount',
          'commandPrefix',
        ]),
      );

      // Add a Stream bot
      const added = await rpc.methods.get('endpoint-add')!.handler({
        id: 'ding-main',
        values: {
          appKey: 'ding-synthetic-key',
          appSecret: 'ding-synthetic-secret',
          robotCode: 'ding-synthetic-robot',
          mode: 'stream',
          webhookPath: '/dingtalk/main',
          commandPrefix: '/',
          cardButtonCount: '3',
        },
        expectedGeneration: 1,
        expectedRevision: initial.runtime.revision,
      }, call) as { runtime: { revision: number | null; endpoints: Array<{ instanceId: string }> } };

      const instanceId = added.runtime.endpoints[0]!.instanceId;

      // Stale revision rejected
      await expect(rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        id: 'ding-main',
        values: { mode: 'webhook' },
        expectedGeneration: 1,
        expectedRevision: 99,
      }, call)).rejects.toMatchObject({ code: 'conflict' });

      // In-place update of mode, webhookPath, commandPrefix='' and cardButtonCount
      const updated = await rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        id: 'ding-main',
        values: {
          mode: 'webhook',
          webhookPath: '/dingtalk/hook-v2',
          apiBaseUrl: 'https://proxy.example.com',
          cardButtonCount: '4',
          commandPrefix: '',
        },
        expectedGeneration: 1,
        expectedRevision: added.runtime.revision,
      }, call) as { runtime: { revision: number | null } };

      const view = await rpc.methods.get('status')!.handler({}, call) as {
        configured: Array<{ id: string; values: Record<string, string> }>;
      };
      expect(view.configured[0]?.values).toMatchObject({
        appKey: '••••••',
        appSecret: '••••••',
        mode: 'webhook',
        webhookPath: '/dingtalk/hook-v2',
        apiBaseUrl: 'https://proxy.example.com',
        cardButtonCount: '4',
      });
      expect(JSON.stringify(view)).not.toContain('ding-synthetic-secret');

      // Remove cleanly
      await rpc.methods.get('endpoint-remove')!.handler({
        instanceId,
        expectedGeneration: 1,
        expectedRevision: updated.runtime.revision,
      }, call);

      const finalStatus = await rpc.methods.get('status')!.handler({}, call) as { configured: unknown[] };
      expect(finalStatus.configured).toHaveLength(0);
    } finally {
      await store.close();
      await index.stop();
    }
  });

  it('pages/index custom TSX workbench satisfies contract, security, RPC, and non-colliding keyword rules', async () => {
    const pagesDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = readdirSync(pagesDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    const pkgRequire = createRequire(path.resolve(import.meta.dirname, '../package.json'));
    const tailwindClassesPath = pkgRequire.resolve('@zhin.js/console-ui/tailwind-classes');
    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };

    const contents = files.map((file) => ({
      file,
      content: readFileSync(path.join(pagesDir, file), 'utf8'),
    }));
    const indexTsx = contents.find((entry) => entry.file === 'index.tsx')?.content ?? '';
    const workbenchTs = contents.find((entry) => entry.file === 'workbench.ts')?.content ?? '';
    const combined = contents.map((entry) => entry.content).join('\n');

    expect(indexTsx).not.toContain('AdapterConsolePage');
    expect(dingtalkPageMeta.requiredPermissions).toEqual(['dingtalk:read']);
    expect((dingtalkPageMeta as unknown as Record<string, unknown>).section).toBeUndefined();
    const zhKeywords = Array.isArray(dingtalkPageMeta.keywords)
      ? dingtalkPageMeta.keywords
      : (dingtalkPageMeta.keywords?.['zh-CN'] ?? []);
    const enKeywords = Array.isArray(dingtalkPageMeta.keywords)
      ? dingtalkPageMeta.keywords
      : (dingtalkPageMeta.keywords?.en ?? []);
    expect(zhKeywords.length).toBeGreaterThan(0);
    expect(enKeywords.length).toBeGreaterThan(0);
    expect(zhKeywords.map((k) => k.toLowerCase())).not.toContain(dingtalkPageMeta.title.toLowerCase());
    expect(enKeywords.map((k) => k.toLowerCase())).not.toContain(
      dingtalkPageMeta.titleI18n?.en?.toLowerCase(),
    );

    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    for (const { file, content } of contents) {
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog|h1)\b/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        expect(classifyClassList(match[1]), `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }

    expect(combined).toContain('res.text()');
    expect(combined).toContain('JSON.parse');
    expect(combined).toContain('handleUnauthorized');
    expect(combined).toContain('useLocale');
    expect(combined).toContain('resolveDingtalkPluginId');
    expect(combined).toContain('/scope/');
    expect(combined).toContain('AdapterWorkbenchShell');
    expect(combined).toContain('AdapterAccountCard');
    expect(combined).toContain('AdapterEmptyGuide');
    expect(combined).not.toContain('WorkbenchHero');
    expect(combined).not.toContain('PipelineFlow');
    expect(combined).not.toContain('MasterDetailWorkbench');
    expect(combined).not.toContain('BotRailItem');
    expect(combined).toContain('WorkbenchDrawer');
    expect(workbenchTs).toContain('buildWebhookUrl');
    expect(workbenchTs).toContain('endpointKey');
    expect(combined).toContain('prefill');
    expect(combined).toContain('variant="destructive"');
    expect(combined).not.toMatch(/<Button[^>]*variant="destructive"/u);
  });
});

function extractTextAndButtonAudit(html: string): {
  readonly duplicateChunks: readonly [string, number][];
  readonly nestedButtons: boolean;
  readonly unbalancedButtons: boolean;
} {
  const skippedTags = new Set(['style', 'code', 'pre']);
  let skipDepth = 0;
  let buttonDepth = 0;
  let nestedButtons = false;
  let unbalancedButtons = false;
  const counts = new Map<string, number>();

  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      if (skipDepth === 0 && pos < html.length) {
        const tail = html.slice(pos).replace(/\s+/gu, ' ').trim();
        if (tail.length >= 16) counts.set(tail, (counts.get(tail) ?? 0) + 1);
      }
      break;
    }
    if (skipDepth === 0 && lt > pos) {
      const chunk = html.slice(pos, lt).replace(/\s+/gu, ' ').trim();
      if (chunk.length >= 16) {
        counts.set(chunk, (counts.get(chunk) ?? 0) + 1);
      }
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) break;
    const rawTag = html.slice(lt + 1, gt).trim();
    if (rawTag && !rawTag.startsWith('!') && !rawTag.startsWith('?')) {
      const closing = rawTag.startsWith('/');
      const nameToken = (closing ? rawTag.slice(1) : rawTag).split(/[\s/]/u, 1)[0]?.toLowerCase() ?? '';
      const selfClosing = rawTag.endsWith('/');
      if (skippedTags.has(nameToken) && !selfClosing) {
        skipDepth = closing ? Math.max(0, skipDepth - 1) : skipDepth + 1;
      }
      if (nameToken === 'button' && !selfClosing) {
        if (closing) {
          buttonDepth -= 1;
          if (buttonDepth < 0) {
            unbalancedButtons = true;
            buttonDepth = 0;
          }
        } else {
          if (buttonDepth > 0) nestedButtons = true;
          buttonDepth += 1;
        }
      }
    }
    pos = gt + 1;
  }
  if (buttonDepth !== 0) unbalancedButtons = true;

  const duplicateChunks = [...counts.entries()].filter(([, n]) => n > 1);
  return { duplicateChunks, nestedButtons, unbalancedButtons };
}

describe('dingtalk workbench SSR, normalizers & RPC client', () => {
  const pkgRequire = createRequire(import.meta.url);
  const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
  const { renderToString } = consoleUiRequire('react-dom/server') as {
    renderToString: (element: React.ReactElement) => string;
  };
  (globalThis as { React?: typeof React }).React = React;

  function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
    return renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale },
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(DingtalkWorkbenchPage, { ...props, localeOverride: locale }),
        ),
      ),
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('normalizes empty, null, and populated status, summaries, and drift payloads without crashing', () => {
    const emptyStatus = normalizeStatus({});
    expect(emptyStatus.configured).toEqual([]);
    expect(emptyStatus.runtime).toBeUndefined();
    expect(normalizeStatus({ runtime: {} }).runtime?.endpoints).toEqual([]);
    expect(normalizeStatus(null).configured).toEqual([]);
    expect(normalizeEndpointSummaries(null)).toEqual([]);
    expect(normalizeEndpointSummaries({})).toEqual([]);

    const emptyDrift = normalizeDingtalkDrift(null);
    expect(emptyDrift.authority).toBe('config');
    expect(emptyDrift.entries).toEqual([]);

    const populatedDrift = normalizeDingtalkDrift({
      authority: 'snapshot',
      entries: [
        {
          id: 'dt-main',
          kind: 'changed',
          instanceId: 'dingtalk:dt-main',
          desiredEnabled: true,
          origin: 'snapshot',
          fields: [{ path: 'appKey' }, { path: 'webhookPath' }],
        },
        {
          id: 'dt-extra',
          kind: 'config_only',
          origin: 'config',
        },
      ],
      unverified: [{ id: 'dt-legacy' }],
      canImport: true,
      canWriteback: true,
    });
    expect(populatedDrift.authority).toBe('snapshot');
    expect(populatedDrift.entries).toHaveLength(2);
    expect(populatedDrift.entries[0]?.fields).toEqual(['appKey', 'webhookPath']);
    expect(populatedDrift.unverifiedIds).toEqual(['dt-legacy']);
    expect(populatedDrift.canWriteback).toBe(true);
  });

  it('sends endpointKey in endpoint.test RPC and forwards drift import/writeback parameters', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          success: true,
          data: { ok: true, latencyMs: 12, message: 'OK', echo: parsed },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await testDingtalkEndpoint('dingtalk', 'dt-stream');
    await importDingtalkEndpoint('dingtalk', { id: 'dt-cfg', start: true, expectedRevision: 3 });
    await writebackDingtalkEndpoints('dingtalk', { ids: ['dt-stream'], expectedGeneration: 2 });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const body0 = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body0).toEqual({
      type: 'endpoint.test',
      adapter: 'dingtalk',
      endpointKey: 'dt-stream',
    });

    const body1 = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? '{}'));
    expect(body1).toEqual({
      type: 'plugin.dingtalk.endpoint-import',
      data: { id: 'dt-cfg', start: true, expectedRevision: 3 },
    });

    const body2 = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body ?? '{}'));
    expect(body2).toEqual({
      type: 'plugin.dingtalk.endpoint-writeback',
      data: { ids: ['dt-stream'], expectedGeneration: 2 },
    });
  });

  it('validates and prefills DingtalkAccountForm cleanly', () => {
    const t = DINGTALK_WORKBENCH_MESSAGES['zh-CN'];
    expect(validateDingtalkForm(emptyDingtalkFormValues(), 'add', t)).toBe(t.valIdRequired);
    expect(validateDingtalkForm({ ...emptyDingtalkFormValues(), id: 'dt-1' }, 'add', t)).toBe(t.valAppKeyRequired);
    // Replace allows blank appKey/appSecret so backend inheritSecretFields reuses saved secrets
    expect(validateDingtalkForm({ ...emptyDingtalkFormValues(), id: 'dt-renamed', appKey: '', appSecret: '' }, 'replace', t)).toBeNull();

    const status = normalizeStatus({
      fields: [
        { key: 'mode', label: 'Mode', type: 'select' },
        { key: 'appKey', label: 'AppKey', type: 'text', env: true },
        { key: 'appSecret', label: 'AppSecret', type: 'password', secret: true },
        { key: 'webhookPath', label: 'Webhook', type: 'text' },
      ],
      configured: [
        {
          id: 'dt-1',
          instanceId: 'dingtalk:dt-1',
          values: {
            mode: 'webhook',
            appKey: '${DING_APP_KEY}',
            appSecret: '••••••',
            webhookPath: '/dingtalk/custom',
          },
        },
      ],
      runtime: { canManage: true, canUpdate: true, canReplace: true, endpoints: [] },
    });
    const [account] = buildAccountViews(status, []);
    expect(account).toBeDefined();

    const prefilled = prefillDingtalkForm(account!, status.fields);
    expect(prefilled.values.mode).toBe('webhook');
    expect(prefilled.values.appKey).toBe('${DING_APP_KEY}');
    expect(prefilled.values.appSecret).toBe('');
    expect(prefilled.values.webhookPath).toBe('/dingtalk/custom');

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(DingtalkAccountForm, {
          mode: 'edit',
          values: prefilled.values,
          initialValues: prefilled.initialValues,
          originalId: 'dt-1',
          instanceId: 'dingtalk:dt-1',
          status,
          locale: 'zh-CN',
          msg: t,
          submitting: false,
          error: 'Invalid credentials',
          onChange: () => undefined,
          onSubmit: async () => undefined,
          onCancel: () => undefined,
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('Invalid credentials');
    const formAudit = extractTextAndButtonAudit(formHtml);
    expect(formAudit.nestedButtons).toBe(false);
    expect(formAudit.unbalancedButtons).toBe(false);
  });

  it('renders cleanly on empty {} / null initial props in zh-CN and en without duplicate text or nested buttons', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      const emptyObjHtml = renderWorkbench({ initialStatus: {}, initialEndpoints: {}, initialDrift: {} }, locale);
      const nullHtml = renderWorkbench({ initialStatus: null, initialEndpoints: null, initialDrift: null }, locale);
      expect(emptyObjHtml.length).toBeGreaterThan(200);
      expect(nullHtml.length).toBeGreaterThan(200);
      expect(emptyObjHtml).toContain('data-slot="adapter-workbench-shell"');
      expect(emptyObjHtml).toContain('data-slot="adapter-empty-guide"');
      expect(emptyObjHtml).not.toContain('data-slot="workbench-hero"');
      expect(emptyObjHtml).not.toContain('data-slot="pipeline-flow"');

      const auditEmpty = extractTextAndButtonAudit(emptyObjHtml);
      expect(auditEmpty.nestedButtons).toBe(false);
      expect(auditEmpty.unbalancedButtons).toBe(false);
      expect(auditEmpty.duplicateChunks, `${locale} empty duplicate text`).toEqual([]);

      const auditNull = extractTextAndButtonAudit(nullHtml);
      expect(auditNull.nestedButtons).toBe(false);
      expect(auditNull.unbalancedButtons).toBe(false);
      expect(auditNull.duplicateChunks, `${locale} null duplicate text`).toEqual([]);
    }
  });

  it('renders populated Stream & Webhook accounts across Tab 1 and Tab 2 in zh-CN and en cleanly', () => {
    const populatedProps = {
      pluginId: 'dingtalk',
      initialStatus: {
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [
          {
            id: 'dt-stream',
            instanceId: 'dingtalk:dt-stream',
            values: {
              mode: 'stream',
              appKey: 'dingak_stream_01',
              appSecret: '••••••',
              robotCode: 'robot_01',
              apiBaseUrl: 'https://oapi.dingtalk.com',
            },
          },
          {
            id: 'dt-hook',
            instanceId: 'dingtalk:dt-hook',
            values: {
              mode: 'webhook',
              appKey: 'dingak_hook_02',
              appSecret: '••••••',
              webhookPath: '/dingtalk/hook-2',
            },
          },
        ],
        runtime: {
          adapterId: 'dingtalk',
          generation: 5,
          revision: 3,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            {
              endpointId: 'dt-stream',
              canonicalId: 'dt-stream',
              instanceId: 'dingtalk:dt-stream',
              started: true,
              desiredEnabled: true,
              admitted: true,
            },
            {
              endpointId: 'dt-hook',
              canonicalId: 'dt-hook',
              instanceId: 'dingtalk:dt-hook',
              started: false,
              desiredEnabled: false,
              admitted: false,
            },
          ],
        },
      },
      initialEndpoints: {
        endpoints: [
          {
            endpoint: { adapter: 'dingtalk', id: 'dt-stream' },
            name: 'dt-stream',
            status: 'online',
            connected: true,
            phase: 'online',
            messageStats: { sent: 6, received: 12 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        entries: [
          { id: 'dt-stream', kind: 'changed', fields: ['robotCode'] },
          { id: 'dt-from-cfg', kind: 'config_only' },
        ],
        unverified: ['dt-unverified'],
        canImport: true,
        canWriteback: true,
      },
      initialTestFeedback: {
        'dingtalk:dt-stream': {
          accountKey: 'dingtalk:dt-stream',
          instanceId: 'dingtalk:dt-stream',
          endpointKey: 'dt-stream',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 28,
          phase: 'online',
          transportState: 'stream-connected',
          message: 'Stream gateway reachable',
          testedAt: 1730000005000,
        },
      },
    };

    for (const locale of ['zh-CN', 'en'] as const) {
      const runtimeHtml = renderWorkbench({ ...populatedProps, initialTab: 'runtime' }, locale);
      expect(runtimeHtml).toContain('data-slot="adapter-workbench-shell"');
      expect(runtimeHtml).toContain('data-slot="adapter-account-grid"');
      expect(runtimeHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
      expect(runtimeHtml).not.toContain('data-slot="workbench-hero"');
      expect(runtimeHtml).toContain('dt-stream');
      expect(runtimeHtml).toContain('/scope/dingtalk/');
      expect(runtimeHtml).toContain('28 ms');
      expect(runtimeHtml).toContain('Stream gateway reachable');
      expect(runtimeHtml).toContain(locale === 'en' ? 'DingTalk' : '钉钉');
      const runtimeAudit = extractTextAndButtonAudit(runtimeHtml);
      expect(runtimeAudit.nestedButtons).toBe(false);
      expect(runtimeAudit.unbalancedButtons).toBe(false);
      expect(runtimeAudit.duplicateChunks, `${locale} runtime duplicate text`).toEqual([]);

      const guideHtml = renderWorkbench({ ...populatedProps, initialTab: 'guide' }, locale);
      expect(guideHtml).toContain('https://open.dingtalk.com');
      expect(guideHtml).toContain('dt-from-cfg');
      const guideAudit = extractTextAndButtonAudit(guideHtml);
      expect(guideAudit.nestedButtons).toBe(false);
      expect(guideAudit.unbalancedButtons).toBe(false);
      expect(guideAudit.duplicateChunks, `${locale} guide duplicate text`).toEqual([]);
    }
  });
});

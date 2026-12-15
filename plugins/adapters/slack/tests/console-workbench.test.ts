import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { classifyClass } from '@zhin.js/console-ui/tailwind-classes';
import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import consoleUiEslint from '@zhin.js/console-ui/eslint';
import { rootPluginId } from 'zhin.js';
import { defineAdapter } from 'zhin.js/adapter';
import type { PluginConsoleRpcCall } from '@zhin.js/plugin-runtime';
import {
  TypeScriptClientBuilder,
  extractPageMetadata,
} from '@zhin.js/pagemanager/client-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import { SlackAdapter } from '../src/adapter.js';
import { createSlackConsoleRpc } from '../src/console.js';
import { slackConsoleSpec } from '../src/console-spec.js';
import SlackWorkbenchPage, { meta as pageMeta } from '../pages/index/index.js';
import {
  AccountEditorDrawer,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  SlackAccountForm,
  buildSlackAccountSubmitPayload,
} from '../pages/index/AccountDialogs.js';
import { OnboardingGuidePanel } from '../pages/index/OnboardingGuidePanel.js';
import {
  SLACK_ADAPTER_KEY,
  SLACK_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callPluginRpc,
  createSlackTranslator,
  importSlackEndpoint,
  normalizeDrift,
  normalizeDriftReport,
  normalizeEndpointSummaries,
  normalizeLogLevel,
  normalizeStatus,
  shouldPollSlackAccounts,
  testSlackEndpointConnection,
  writebackSlackEndpoints,
} from '../pages/index/workbench.js';

const temporary: string[] = [];
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pagesDir = join(packageRoot, 'pages/index');
const pageSource = join(pagesDir, 'index.tsx');

const noopI18n = createSlackTranslator('zh-CN');

function renderWorkbench(
  props: Record<string, unknown> = {},
  locale: 'zh-CN' | 'en' = 'zh-CN',
): string {
  return renderToString(
    React.createElement(
      ConsoleUiI18nProvider,
      { locale },
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(SlackWorkbenchPage, props),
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

function findDuplicateVisibleTexts(html: string): Array<[string, number]> {
  const textChunks: string[] = [];
  const skippedTags = new Set(['style', 'code', 'pre', 'script']);
  let skipDepth = 0;
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) break;
    if (skipDepth === 0 && lt > pos) {
      const chunk = html.slice(pos, lt).replace(/\s+/gu, ' ').trim();
      if (chunk.length >= 16) textChunks.push(chunk);
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) break;
    const rawTag = html.slice(lt + 1, gt).trim();
    const closing = rawTag.startsWith('/');
    const nameToken = (closing ? rawTag.slice(1) : rawTag).split(/[\s/]/u, 1)[0]?.toLowerCase() ?? '';
    const selfClosing = rawTag.endsWith('/');
    if (skippedTags.has(nameToken) && !selfClosing) {
      skipDepth = closing ? Math.max(0, skipDepth - 1) : skipDepth + 1;
    }
    pos = gt + 1;
  }
  const counts = new Map<string, number>();
  for (const chunk of textChunks) {
    counts.set(chunk, (counts.get(chunk) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n > 1);
}

class MockProbeSlackAdapter extends SlackAdapter {
  constructor(context: ConstructorParameters<typeof SlackAdapter>[0]) {
    super(context, {
      adapter: async (request) => ({
        config: request,
        data: { ok: true, team_id: 'T_TEAM1', user_id: 'U_BOT1' },
        status: 200,
        statusText: 'OK',
        headers: {},
        request: { path: '/api/auth.test' },
      }),
    });
  }
}

describe('slack console workbench', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await Promise.all(temporary.splice(0).map((p) => rm(p, { recursive: true })));
  });

  it('exposes static definePage metadata and compiles without AdapterConsolePage', async () => {
    const source = await readFile(pageSource, 'utf8');
    const metadata = extractPageMetadata(source, pageSource);
    expect(metadata).toMatchObject({
      title: 'Slack 应用',
      titleI18n: { en: 'Slack App' },
      icon: 'Hash',
      requiredPermissions: ['slack:read'],
    });
    expect(metadata.section).toBeUndefined();
    expect(metadata.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(metadata.title.toLowerCase());
    expect(metadata.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(metadata.titleI18n?.en?.toLowerCase());

    const project = await mkdtemp(join(tmpdir(), 'zhin-slack-page-build-'));
    temporary.push(project);
    const builder = new TypeScriptClientBuilder({
      projectRoot: packageRoot,
      outDir: join(project, 'dist/client'),
      publicBase: '/assets/client',
    });
    const artifact = await builder.load<{
      module: string;
      metadata: { title?: string };
    }>(pageSource, {
      feature: 'zhin.page',
      owner: 'root/slack',
      localName: 'index',
    });
    expect(artifact.module).toMatch(/^\/assets\/client\//u);
    expect(artifact.metadata.title).toBe('Slack 应用');

    const contents = await readFile(
      join(project, 'dist/client', artifact.module.split('/').pop() ?? ''),
      'utf8',
    );
    expect(source).not.toContain('createAdapterConsolePage');
    expect(source).not.toContain('AdapterConsolePage');
    expect(contents).not.toContain('createAdapterConsolePage');
    expect(contents).toContain('SlackWorkbenchPage');
    expect(contents).toContain('/scope/');
  });

  it('retains createSlackConsoleRpc compatibility with logLevel, commandPrefix, CAS, and replace', async () => {
    const repository = new MemoryDesiredRepository();
    const harness = await createAdapterHarness(
      defineAdapter({
        capabilities: ['inbound', 'outbound'],
        createAdapter: (context) => new MockProbeSlackAdapter(context),
      }),
      { endpoints: [] },
      { name: 'slack', repository },
    );

    try {
      await harness.index.activate(new AbortController().signal);
      const rpc = createSlackConsoleRpc(() => ({ endpoints: [] }));
      const owner = rootPluginId();
      const call: PluginConsoleRpcCall = {
        signal: new AbortController().signal,
        runtime: {
          owner,
          generation: 1,
          operator: true,
          project: () => harness.index.forOwner(owner),
        },
      };

      const statusHandler = rpc.methods.get('status')!.handler;
      const initialStatus = await statusHandler({}, call) as Record<string, unknown>;
      expect(initialStatus.adapterKey).toBe(SLACK_ADAPTER_KEY);
      expect(initialStatus.canAdd).toBe(true);
      expect(initialStatus.canRemove).toBe(true);

      const fields = initialStatus.fields as Array<{
        key: string;
        placeholder?: string;
        options?: Array<{ value: string }>;
      }>;
      const logLevelField = fields.find((f) => f.key === 'logLevel');
      expect(logLevelField?.options?.map((o) => o.value)).toEqual(['error', 'warn', 'info', 'debug']);
      expect(fields.find((f) => f.key === 'clientPingTimeout')?.placeholder).toBe('15000');
      expect(fields.find((f) => f.key === 'streamingIntervalMs')?.placeholder).toBe('1000');
      expect(fields.some((f) => f.key === 'commandPrefix')).toBe(true);
      expect(slackConsoleSpec.readPermission).toBe('slack:read');
      expect(slackConsoleSpec.writePermission).toBe('slack:write');

      const addRes = await rpc.methods.get('endpoint-add')!.handler({
        id: 'ws-main',
        expectedGeneration: 1,
        expectedRevision: harness.adapter.revision,
        values: {
          token: 'xoxb-secret-token-1',
          appToken: 'xapp-secret-app-1',
          socketMode: 'true',
          logLevel: 'info',
          commandPrefix: '!',
          clientPingTimeout: '20000',
          streaming: 'true',
          streamingIntervalMs: '1200',
        },
      }, call) as { saved: boolean; runtime: { revision: number } };
      expect(addRes.saved).toBe(true);

      // Stale CAS revision is rejected.
      await expect(
        rpc.methods.get('endpoint-update')!.handler({
          id: 'ws-main',
          expectedGeneration: 1,
          expectedRevision: 0,
          values: { logLevel: 'debug' },
        }, call),
      ).rejects.toMatchObject({ code: 'conflict' });

      // Valid update modifies mutable fields including 4-level logLevel and clearing commandPrefix.
      const updateRes = await rpc.methods.get('endpoint-update')!.handler({
        id: 'ws-main',
        expectedGeneration: 1,
        expectedRevision: addRes.runtime.revision,
        values: {
          logLevel: 'debug',
          commandPrefix: '',
          webhookPath: '/slack/custom-events',
          streaming: 'false',
        },
      }, call) as { saved: boolean; runtime: { revision: number; endpoints: Array<{ instanceId: string }> } };
      expect(updateRes.saved).toBe(true);

      // Unprovable credential change uses endpoint-replace cleanly with instanceId.
      const replaceRes = await rpc.methods.get('endpoint-replace')!.handler({
        instanceId: updateRes.runtime.endpoints[0]!.instanceId,
        id: 'ws-main',
        expectedGeneration: 1,
        expectedRevision: updateRes.runtime.revision,
        values: {
          token: 'xoxb-secret-token-1',
          signingSecret: 'signing-secret-abc',
          socketMode: 'false',
          webhookPath: '/slack/custom-events',
          logLevel: 'error',
        },
      }, call) as { saved: boolean };
      expect(replaceRes.saved).toBe(true);

      const afterStatus = await statusHandler({}, call) as {
        configured: Array<{ id: string; values: Record<string, string> }>;
      };
      const entry = afterStatus.configured.find((c) => c.id === 'ws-main');
      expect(entry).toBeDefined();
      expect(entry?.values.socketMode).toBe('false');
      expect(entry?.values.logLevel).toBe('error');
      expect(entry?.values.webhookPath).toBe('/slack/custom-events');
      expect(JSON.stringify(afterStatus)).not.toContain('xoxb-secret-token-1');
      expect(JSON.stringify(afterStatus)).not.toContain('xapp-secret-app-1');
      expect(JSON.stringify(afterStatus)).not.toContain('signing-secret-abc');
    } finally {
      await harness.stop();
    }
  });

  it('defensively normalizes empty {} or null RPC payloads without throwing', () => {
    const emptyStatus = normalizeStatus({});
    expect(emptyStatus).toMatchObject({
      adapterKey: 'slack',
      configured: [],
      running: [],
      fields: [],
      canAdd: false,
      canRemove: false,
      configStore: false,
    });
    expect(normalizeStatus(null).configured).toEqual([]);
    expect(normalizeEndpointSummaries({})).toEqual([]);
    expect(normalizeDrift({})).toEqual({ hasDrift: false, entries: [] });
    expect(normalizeDrift({ entries: [{ id: 'ws', kind: 'snapshot_only' }] })).toEqual({
      hasDrift: true,
      entries: [{ id: 'ws', state: 'snapshot_only' }],
    });
    expect(normalizeDriftReport(null)).toEqual({
      authority: 'config',
      entries: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    });
    expect(normalizeDriftReport({
      authority: 'snapshot',
      canWriteback: true,
      entries: [{ id: 'console-app', kind: 'snapshot_only', origin: 'console' }],
    }).hasDivergence).toBe(false);
    expect(normalizeLogLevel('unknown')).toBe('warn');
    expect(normalizeLogLevel('debug')).toBe('debug');
    expect(buildAccountViews(emptyStatus, [])).toEqual([]);
  });

  it('builds Slack account views with Socket/HTTP modes, logLevel, commandPrefix, proxies, and chat href', () => {
    const status = normalizeStatus({
      configured: [
        {
          id: 'ws-http',
          instanceId: 'inst-slack-1',
          values: {
            socketMode: 'false',
            webhookPath: 'slack/hook',
            logLevel: 'debug',
            clientPingTimeout: '18000',
            streaming: 'false',
            streamingIntervalMs: '1500',
            'webApiProxy.port': '7890',
            'streamProxy.port': '7891',
            'streamProxy.serverName': 'proxy.internal',
            commandPrefix: '!',
            token: '${SLACK_BOT_TOKEN}',
            signingSecret: '••••••',
          },
        },
      ],
      runtime: {
        generation: 1,
        revision: 2,
        canManage: true,
        endpoints: [
          { endpointId: 'ws-http', instanceId: 'inst-slack-1', canonicalId: 'slack~ws-http', desiredEnabled: true, started: true, admitted: true },
        ],
      },
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          adapter: 'slack',
          name: 'ws-http',
          status: 'online',
          phase: 'online',
          connected: true,
          transportLabel: 'HTTP Events',
          endpoint: { id: 'ws-http', name: 'ws-http' },
        },
      ],
    });

    const accounts = buildAccountViews(status, summaries);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: 'ws-http',
      canonicalId: 'slack~ws-http',
      mode: 'http',
      webhookPath: '/slack/hook',
      logLevel: 'debug',
      clientPingTimeout: '18000',
      streaming: false,
      streamingIntervalMs: '1500',
      webApiProxyPort: '7890',
      streamProxyPort: '7891',
      streamProxyServerName: 'proxy.internal',
      commandPrefix: '!',
      tokenDisplay: '${SLACK_BOT_TOKEN}',
      running: true,
      online: true,
      phase: 'online',
    });

    expect(buildWebhookUrl('https://bot.example.com/', 'slack/events')).toBe('https://bot.example.com/slack/events');
    expect(accountChatHref('ws/main')).toBe('/scope/slack/ws%2Fmain');
  });

  it('sends plugin RPC params inside { data } and endpoint.test at top-level via apiFetch', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await callPluginRpc('slack', 'endpoint-add', { id: 'ws1', values: { token: 'xoxb-1' } });
    const pluginCallBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(pluginCallBody.type).toBe('plugin.slack.endpoint-add');
    expect(pluginCallBody.data).toEqual({ id: 'ws1', values: { token: 'xoxb-1' } });
    expect(pluginCallBody.id).toBeUndefined();

    await testSlackEndpointConnection('ws1');
    const consoleCallBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(consoleCallBody).toMatchObject({
      type: 'endpoint.test',
      adapter: 'slack',
      endpointKey: 'ws1',
    });

    await importSlackEndpoint('slack', {
      id: 'ws1',
      start: true,
      expectedGeneration: 1,
      expectedRevision: 2,
      confirmMigration: true,
    });
    expect(JSON.parse(String((fetchMock.mock.calls[2]?.[1] as RequestInit).body))).toMatchObject({
      type: 'plugin.slack.endpoint-import',
      data: { id: 'ws1', start: true, expectedGeneration: 1, expectedRevision: 2, confirmMigration: true },
    });

    await writebackSlackEndpoints('slack', { ids: ['ws1'], expectedGeneration: 1 });
    expect(JSON.parse(String((fetchMock.mock.calls[3]?.[1] as RequestInit).body))).toMatchObject({
      type: 'plugin.slack.endpoint-writeback',
      data: { ids: ['ws1'], expectedGeneration: 1 },
    });
  });

  it('mounts safely with empty {} and null payloads across all workbench primitives', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderWorkbench({})).not.toThrow();

    for (const emptyProps of [
      { initialStatus: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderWorkbench(emptyProps);
      expect(html).toContain('data-slot="workbench-hero"');
      expect(html).toContain('data-tone="indigo"');
      expect(html).toContain('data-slot="workbench-metrics"');
      expect(html).toContain('data-slot="pipeline-flow"');
      expect(html).toContain('data-slot="master-detail-workbench"');
      expect(html.match(/data-slot="pipeline-step"/gu)).toHaveLength(4);
      assertNoNestedButtons(html);
      expect(findDuplicateVisibleTexts(html)).toEqual([]);
    }

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(OnboardingGuidePanel, { accounts, i18n: noopI18n })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(AccountEditorDrawer, {
        mode: { open: false },
        status: emptyStatus,
        onClose: () => {},
        onSubmit: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(DeleteAccountDialog, {
        target: null,
        onClose: () => {},
        onConfirm: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(MigrationConfirmDialog, {
        open: false,
        onClose: () => {},
        onConfirm: async () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();

    expect(SLACK_DICTIONARY['Slack 应用']).toBe('Slack App');
  });

  it('renders populated Socket/Events accounts, BotRailItem, inline endpoint.test probe, /scope/slack link, and zero duplicate texts in zh-CN & en', () => {
    const populatedProps = {
      initialStatus: {
        adapterKey: 'slack',
        displayName: 'Slack',
        docsUrl: 'https://zhin.js.org/adapters/slack',
        configStore: true,
        canAdd: true,
        canRemove: true,
        fields: slackConsoleSpec.fields,
        configured: [
          {
            id: 'ws-socket',
            instanceId: 'inst-1',
            values: {
              socketMode: 'true',
              token: '••••••',
              appToken: '••••••',
              logLevel: 'info',
              streaming: 'true',
              streamingIntervalMs: '1000',
              commandPrefix: '!',
            },
          },
          {
            id: 'ws-events',
            instanceId: 'inst-2',
            values: {
              socketMode: 'false',
              webhookPath: '/slack/events-corp',
              token: '••••••',
              signingSecret: '••••••',
              logLevel: 'debug',
            },
          },
        ],
        runtime: {
          adapterId: 'slack',
          generation: 2,
          revision: 5,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            { instanceId: 'inst-1', canonicalId: 'slack~ws-socket', endpointId: 'ws-socket', desiredEnabled: true, started: true, admitted: true },
            { instanceId: 'inst-2', canonicalId: 'slack~ws-events', endpointId: 'ws-events', desiredEnabled: false, started: false, admitted: false },
          ],
        },
      },
      initialEndpoints: {
        endpoints: [
          {
            adapter: 'slack',
            name: 'ws-socket',
            status: 'online',
            phase: 'online',
            connected: true,
            endpoint: { id: 'ws-socket', name: 'ws-socket' },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'ws-yaml', kind: 'config_only', desiredEnabled: false }],
      },
      initialTestFeedback: {
        'ws-socket': {
          accountId: 'ws-socket',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 14,
          phase: 'online',
          transportState: 'connected',
          message: 'auth.test verified T_TEAM1',
          testedAt: Date.now(),
        },
      },
    };

    const zhHtml = renderWorkbench(populatedProps, 'zh-CN');
    expect(zhHtml).toContain('data-slot="workbench-hero"');
    expect(zhHtml).toContain('data-tone="indigo"');
    expect(zhHtml).toContain('data-slot="pipeline-flow"');
    expect(zhHtml).toContain('data-slot="master-detail-workbench"');
    expect(zhHtml.match(/data-slot="bot-rail-item"/gu)).toHaveLength(2);
    expect(zhHtml).toContain('role="switch"');
    expect(zhHtml).toContain('/scope/slack/ws-socket');
    expect(zhHtml).toContain('14 ms');
    expect(zhHtml).toContain('auth.test verified T_TEAM1');
    expect(zhHtml).toContain('Signing Secret');
    assertNoNestedButtons(zhHtml);
    expect(findDuplicateVisibleTexts(zhHtml)).toEqual([]);

    const enHtml = renderWorkbench({ ...populatedProps, localeOverride: 'en' }, 'en');
    expect(enHtml).toContain('Slack App Workbench');
    expect(enHtml).toContain('Copy Request URL');
    expect(enHtml).toContain('auth.test verified T_TEAM1');
    assertNoNestedButtons(enHtml);
    expect(findDuplicateVisibleTexts(enHtml)).toEqual([]);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(SlackAccountForm, {
          kind: 'add',
          status: normalizeStatus(populatedProps.initialStatus),
          onSubmit: async () => {},
          initialError: 'Bot Token 校验失败示例',
          i18n: noopI18n,
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('Bot Token 校验失败示例');
    assertNoNestedButtons(formHtml);
  });

  it('passes console-ui scale/control hygiene, ESLint rules, and keeps keywords, crypto, and RPC hygiene', async () => {
    const entries = await readdir(pagesDir);
    const sources = await Promise.all(
      entries
        .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
        .map(async (file) => ({ file, code: await readFile(join(pagesDir, file), 'utf8') })),
    );

    expect(entries).not.toContain('index.ts');
    expect(entries).toContain('index.tsx');

    for (const { file, code } of sources) {
      expect(code, file).not.toContain('AdapterConsolePage');
      expect(code, file).not.toContain('createAdapterConsolePage');
      expect(code, file).not.toMatch(/\bMath\.random\b/u);
      expect(code, file).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      if (file.endsWith('.tsx')) {
        expect(code, file).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
        for (const match of code.matchAll(/className="([^"]+)"/gu)) {
          for (const cls of match[1]!.split(/\s+/u).filter(Boolean)) {
            expect(classifyClass(cls), `${file}:${cls}`).toBeNull();
          }
        }
      }
    }

    const workbenchCode = sources.find((s) => s.file === 'workbench.ts')?.code ?? '';
    expect(workbenchCode).toContain('res.text()');
    expect(workbenchCode).toContain('JSON.parse(');
    expect(workbenchCode).toContain('handleUnauthorized(');
    expect(workbenchCode).toContain('apiFetch(');
    expect(workbenchCode).toContain('resolvePluginId(');

    expect(pageMeta.section).toBeUndefined();
    expect(pageMeta.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(pageMeta.title.toLowerCase());
    expect(pageMeta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(pageMeta.titleI18n?.en?.toLowerCase());

    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [
        {
          files: ['**/*.tsx'],
          languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
          ...consoleUiEslint.configs.recommended,
        },
      ],
    });
    const results = await eslint.lintFiles([join(pagesDir, '*.tsx')]);
    const violations = results.flatMap((r) => r.messages);
    expect(violations).toEqual([]);
  });

  it('decouples endpoints in schema.json and validates mode-specific required credentials', async () => {
    const schema = JSON.parse(await readFile(join(packageRoot, 'schema.json'), 'utf8')) as {
      required?: string[];
      properties?: {
        endpoints?: {
          minItems?: number;
          items?: {
            required?: string[];
            allOf?: Array<{
              if?: { properties?: { socketMode?: { const?: boolean } }; required?: string[] };
              then?: { required?: string[] };
              else?: { required?: string[] };
            }>;
          };
        };
      };
    };
    expect(schema.required).toBeUndefined();
    expect(schema.properties?.endpoints?.minItems).toBeUndefined();
    expect(schema.properties?.endpoints?.items?.required).toEqual(['id', 'token']);
    expect(schema.properties?.endpoints?.items?.allOf).toEqual([
      {
        if: { properties: { socketMode: { const: false } }, required: ['socketMode'] },
        then: { required: ['signingSecret'] },
        else: { required: ['appToken'] },
      },
    ]);
  });

  it('allows blank saved secrets on edit/replace, strips irrelevant mode fields, and detects settling accounts for polling', () => {
    const fieldMap = new Map(slackConsoleSpec.fields.map((f) => [f.key, f]));
    const existingAccount = {
      id: 'ws-main',
      instanceId: 'inst-1',
      desiredEnabled: true,
      configuredValues: { socketMode: 'true', token: '••••••', appToken: '••••••' },
      mode: 'socket' as const,
      webhookPath: '/slack/events',
      logLevel: 'warn' as const,
      clientPingTimeout: '15000',
      streaming: true,
      streamingIntervalMs: '1000',
      tokenDisplay: '••••••',
      appTokenDisplay: '••••••',
      running: true,
      online: false,
      phase: 'starting' as const,
    };

    // Replace with renamed ID allows leaving saved token/appToken blank and strips HTTP-only fields
    const replaceRes = buildSlackAccountSubmitPayload({
      isEdit: true,
      account: existingAccount,
      accountId: 'ws-renamed',
      identityChanged: true,
      values: {
        socketMode: 'true',
        token: '',
        appToken: '',
        signingSecret: 'should-not-be-sent',
        webhookPath: '/slack/should-not-be-sent',
        logLevel: 'info',
      },
      initialValues: { socketMode: 'true', logLevel: 'warn' },
      touchedCommandPrefix: false,
      autoStart: true,
      fieldMap,
      t: noopI18n.t,
    });
    expect(replaceRes).toEqual({
      ok: true,
      payload: {
        kind: 'replace',
        instanceId: 'inst-1',
        id: 'ws-renamed',
        autoStart: true,
        values: {
          socketMode: 'true',
          logLevel: 'info',
        },
      },
    });

    // HTTP mode strips Socket-only appToken
    const httpAddRes = buildSlackAccountSubmitPayload({
      isEdit: false,
      accountId: 'ws-http',
      identityChanged: false,
      values: {
        socketMode: 'false',
        token: 'xoxb-123',
        appToken: 'xapp-should-not-be-sent',
        signingSecret: 'secret-123',
        webhookPath: '/slack/events',
        logLevel: 'warn',
      },
      initialValues: {},
      touchedCommandPrefix: false,
      autoStart: true,
      fieldMap,
      t: noopI18n.t,
    });
    expect(httpAddRes).toEqual({
      ok: true,
      payload: {
        kind: 'add',
        id: 'ws-http',
        autoStart: true,
        values: {
          socketMode: 'false',
          token: 'xoxb-123',
          signingSecret: 'secret-123',
          webhookPath: '/slack/events',
          logLevel: 'warn',
        },
      },
    });

    // Polling helper
    expect(shouldPollSlackAccounts([{ online: false, phase: 'starting' }])).toBe(true);
    expect(shouldPollSlackAccounts([{ online: false, phase: 'reconnecting' }])).toBe(true);
    expect(shouldPollSlackAccounts([{ online: false, phase: 'retrying' }])).toBe(true);
    expect(shouldPollSlackAccounts([{ online: true, phase: 'online' }])).toBe(false);
    expect(shouldPollSlackAccounts([{ online: false, phase: 'failed' }])).toBe(false);
    expect(shouldPollSlackAccounts([{ online: false, phase: 'stopped' }])).toBe(false);

    // Edit form renders "留空保持原值" placeholder and hides HTTP-only webhookPath in Socket Mode
    const editFormHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(SlackAccountForm, {
          kind: 'edit',
          account: existingAccount,
          status: normalizeStatus({
            fields: slackConsoleSpec.fields,
            runtime: { canManage: true, canReplace: true, endpoints: [] },
          }),
          onSubmit: async () => {},
          i18n: noopI18n,
        }),
      ),
    );
    expect(editFormHtml).toContain('留空保持原值');
    expect(editFormHtml).not.toContain('webhookPath-adv');
    expect(editFormHtml).not.toContain('signingSecret-adv');
  });
});

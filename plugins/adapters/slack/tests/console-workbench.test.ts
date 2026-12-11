import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { classifyClass } from '@zhin.js/console-ui/tailwind-classes';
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
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
} from '../pages/index/AccountDialogs.js';
import { AccountList } from '../pages/index/AccountList.js';
import { OnboardingGuidePanel } from '../pages/index/OnboardingGuidePanel.js';
import {
  SLACK_ADAPTER_KEY,
  SLACK_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callPluginRpc,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeLogLevel,
  normalizeStatus,
  testSlackEndpointConnection,
} from '../pages/index/workbench.js';

const temporary: string[] = [];
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pagesDir = join(packageRoot, 'pages/index');
const pageSource = join(pagesDir, 'index.tsx');

const noopI18n = {
  locale: 'zh-CN' as const,
  t: (text: string, ...args: readonly unknown[]) =>
    text.replace(/\{(\d+)\}/gu, (_m, i) => String(args[Number(i)] ?? '')),
};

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
    expect(metadata.keywords?.['zh-CN']).not.toContain(metadata.title);
    expect(metadata.keywords?.en).not.toContain(metadata.titleI18n?.en);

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

  it('defensively normalizes empty {} or partial RPC payloads without throwing', () => {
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
          { endpointId: 'ws-http', instanceId: 'inst-slack-1', started: true, admitted: true },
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
  });

  it('mounts cleanly with empty {} payloads (plugin-ui-audit empty-mount regression)', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderToString(React.createElement(SlackWorkbenchPage, {}))).not.toThrow();

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(OnboardingGuidePanel, { accounts, i18n: noopI18n })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(AccountList, {
        accounts,
        selectedId: null,
        canWrite: false,
        canRemove: false,
        busyId: null,
        onSelectAccount: () => {},
        onToggleStart: () => {},
        onTestConnection: () => {},
        onEdit: () => {},
        onDelete: () => {},
        onOpenAdd: () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();
    expect(() =>
      renderToString(React.createElement(AccountEditorDialog, {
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
    expect(() =>
      renderToString(React.createElement(ConnectionTestDialog, {
        state: null,
        onClose: () => {},
        i18n: noopI18n,
      })),
    ).not.toThrow();

    expect(SLACK_DICTIONARY['Slack 应用']).toBe('Slack App');
  });

  it('passes console-ui scale/control hygiene and keeps keywords, crypto, and RPC hygiene', async () => {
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
    expect(pageMeta.keywords?.['zh-CN']).not.toContain(pageMeta.title);
    expect(pageMeta.keywords?.en).not.toContain(pageMeta.titleI18n?.en);
  });
});

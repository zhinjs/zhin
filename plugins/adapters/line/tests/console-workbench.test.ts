import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import consoleUiEslint from '@zhin.js/console-ui/eslint';
import {
  AdapterIndex,
  AdapterManagementError,
  adapterFeatureId,
  endpointEventGatewayToken,
  type EndpointDesiredSnapshot,
} from 'zhin.js/adapter';
import { createCapabilitySlot, createSnapshotView, rootPluginId, type PluginConsoleRpcCall, type SnapshotState } from 'zhin.js';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestEventGateway } from '../../test-utils/endpoint.js';
import lineDefinition from '../adapters/line/index.js';
import { createLineConsoleRpc } from '../src/console.js';
import { LineAdapter } from '../src/adapter.js';
import { normalizeLineApiBaseUrl, resolveLineConfig } from '../src/protocol.js';
import LineWorkbenchPage, { meta } from '../pages/index/index.js';
import {
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
} from '../pages/index/AccountDialogs.js';
import { AccountList } from '../pages/index/AccountList.js';
import { OnboardingGuidePanel } from '../pages/index/OnboardingGuidePanel.js';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  LINE_ADAPTER_KEY,
  LINE_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callPluginRpc,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  normalizeWebhookPath,
  testLineEndpointConnection,
} from '../pages/index/workbench.js';

const packageRoot = existsSync(join(process.cwd(), 'plugins/adapters/line/pages/index'))
  ? join(process.cwd(), 'plugins/adapters/line')
  : process.cwd();
const pagesDir = join(packageRoot, 'pages/index');
const tempDirs: string[] = [];

const noopI18n = {
  locale: 'zh-CN' as const,
  t: (text: string, ...args: readonly unknown[]) =>
    text.replace(/\{(\d+)\}/gu, (_m, i) => String(args[Number(i)] ?? '')),
};

async function createLineRpcFixture() {
  const root = rootPluginId();
  const source = { endpoints: [] };
  let saved: EndpointDesiredSnapshot = { revision: 0, endpoints: [] };
  const repository = {
    load: vi.fn(async () => saved),
    compareAndSet: vi.fn(async (_id: unknown, revision: number, endpoints: EndpointDesiredSnapshot['endpoints'], commitId: string) => {
      if (saved.revision !== revision) {
        throw new AdapterManagementError('conflict', 'synthetic revision conflict');
      }
      saved = structuredClone({ revision: revision + 1, endpoints, commitId });
      return saved;
    }),
  };
  const slot = createCapabilitySlot({
    owner: root,
    feature: adapterFeatureId,
    localName: 'line',
    source: '/fixture/line/adapters/line/index.ts',
    definition: lineDefinition,
  });
  const state: SnapshotState = {
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]),
    config: new Map([[root, source]]),
    capabilities: new Map([[slot.id, slot]]),
    projections: new Map(),
    resources: new Map([[root, new Map([[endpointEventGatewayToken.id, createTestEventGateway()]])]]),
  };
  const index = await AdapterIndex.create([slot], createSnapshotView(1, state), new AbortController().signal, { repository });
  await index.activate(new AbortController().signal);
  const rpc = createLineConsoleRpc(
    { has: () => false, use: () => { throw new Error('No legacy file store'); } },
    () => source,
  );
  const call: PluginConsoleRpcCall = {
    signal: new AbortController().signal,
    runtime: { owner: root, generation: 1, operator: true, project: () => index.forOwner(root) },
  };
  const invoke = (name: string, input: Record<string, unknown> = {}) => rpc.methods.get(name)!.handler(input, call);
  return {
    adapter: index.adapter(slot.id)!,
    invoke,
    saved: () => saved,
    stop: () => index.stop(),
  };
}

describe('line console workbench', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('retains createLineConsoleRpc compatibility and includes webhookPath, apiBaseUrl, and commandPrefix', async () => {
    const lineApiFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/v2/bot/info')) {
        return new Response(JSON.stringify({ userId: 'Ubot-line-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', lineApiFetch);

    const fixture = await createLineRpcFixture();
    try {
      expect(fixture.adapter).toBeInstanceOf(LineAdapter);

      const initialStatus = (await fixture.invoke('status')) as Record<string, unknown>;
      expect(initialStatus.adapterKey).toBe(LINE_ADAPTER_KEY);
      expect(initialStatus.canAdd).toBe(true);
      expect(initialStatus.canRemove).toBe(true);

      const fieldKeys = (initialStatus.fields as Array<{ key: string }>).map((f) => f.key);
      expect(fieldKeys).toEqual(expect.arrayContaining([
        'channelSecret',
        'channelAccessToken',
        'webhookPath',
        'apiBaseUrl',
        'commandPrefix',
      ]));

      expect((initialStatus.runtime as { mutableFields?: string[] }).mutableFields).toEqual(
        expect.arrayContaining(['channelSecret', 'channelAccessToken', 'webhookPath', 'apiBaseUrl', 'commandPrefix']),
      );

      await expect(fixture.invoke('endpoint-add', {
        expectedGeneration: 1,
        expectedRevision: 0,
        id: 'line-main',
        values: {
          channelSecret: 'secret-value-1',
          channelAccessToken: 'token-value-1',
          webhookPath: '/hooks/line-main',
          apiBaseUrl: 'https://proxy.line.example.com/',
          commandPrefix: '!',
        },
      })).resolves.toMatchObject({ saved: true });

      const added = fixture.adapter.list()[0]!;
      await expect(fixture.invoke('endpoint-update', {
        expectedGeneration: 1,
        expectedRevision: 1,
        instanceId: added.instanceId,
        values: {
          channelSecret: '••••••',
          channelAccessToken: '',
          webhookPath: '/hooks/line-v2',
          apiBaseUrl: 'https://api.line.me',
          commandPrefix: '',
        },
      })).resolves.toMatchObject({ saved: true });
      expect(lineApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v2/bot/info'),
        expect.anything(),
      );

      expect(fixture.saved().endpoints[0]!.config).toMatchObject({
        id: 'line-main',
        channelSecret: 'secret-value-1',
        channelAccessToken: 'token-value-1',
        webhookPath: '/hooks/line-v2',
        apiBaseUrl: 'https://api.line.me',
        commandPrefix: '',
      });

      const statusText = JSON.stringify(await fixture.invoke('status'));
      expect(statusText).not.toContain('secret-value-1');
      expect(statusText).not.toContain('token-value-1');
    } finally {
      await fixture.stop();
    }
  });

  it('normalizes whitespace apiBaseUrl to default and rejects invalid schemes', () => {
    const resolved = resolveLineConfig({
      id: 'line-bot',
      channelSecret: 'sec',
      channelAccessToken: 'tok',
      apiBaseUrl: '   ',
    });
    expect(resolved.apiBaseUrl).toBe('https://api.line.me');

    expect(() => resolveLineConfig({
      id: 'line-bot',
      channelSecret: 'sec',
      channelAccessToken: 'tok',
      apiBaseUrl: 'ftp://api.line.me',
    })).toThrow('http or https protocol');

    expect(() => resolveLineConfig({
      id: 'line-bot',
      channelSecret: 'sec',
      channelAccessToken: 'tok',
      apiBaseUrl: 'not-a-valid-url',
    })).toThrow('valid http(s) URL');

    expect(normalizeLineApiBaseUrl('https://proxy.line.example.com///')).toBe('https://proxy.line.example.com');
    expect(normalizeLineApiBaseUrl('  https://proxy.line.example.com/v1//  ')).toBe('https://proxy.line.example.com/v1');
    expect(normalizeLineApiBaseUrl('///')).toBe('https://api.line.me');
  });

  it('normalizes status, webhook URLs, and account view payloads defensively', () => {
    const empty = normalizeStatus({});
    expect(empty.adapterKey).toBe(LINE_ADAPTER_KEY);
    expect(empty.configured).toEqual([]);
    expect(normalizeEndpointSummaries(null)).toEqual([]);
    expect(normalizeDrift(undefined)).toEqual({ hasDrift: false, entries: [] });
    expect(buildAccountViews(empty, [])).toEqual([]);

    const status = normalizeStatus({
      adapterKey: 'line',
      configStore: true,
      canAdd: true,
      canRemove: true,
      configured: [
        {
          id: 'line-official',
          instanceId: 'inst-1',
          values: {
            webhookPath: 'custom/line-hook',
            apiBaseUrl: 'https://proxy.example.com/',
            commandPrefix: '/',
            channelSecret: '${LINE_SECRET}',
            channelAccessToken: '••••••',
          },
        },
      ],
      runtime: {
        generation: 2,
        revision: 4,
        canManage: true,
        endpoints: [
          {
            endpointId: 'line-official',
            instanceId: 'inst-1',
            started: true,
            admitted: true,
          },
        ],
      },
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          adapter: 'line',
          name: 'line-official',
          status: 'online',
          phase: 'online',
          connected: true,
          endpoint: { id: 'line-official', name: 'line-official' },
        },
        {
          adapter: 'discord',
          name: 'ignored',
          status: 'online',
          connected: true,
        },
      ],
    });

    const accounts = buildAccountViews(status, summaries);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: 'line-official',
      webhookPath: '/custom/line-hook',
      apiBaseUrl: 'https://proxy.example.com',
      commandPrefix: '/',
      channelSecretDisplay: '${LINE_SECRET}',
      channelAccessTokenDisplay: '••••••',
      running: true,
      online: true,
      phase: 'online',
    });

    expect(normalizeWebhookPath('')).toBe(DEFAULT_WEBHOOK_PATH);
    expect(normalizeWebhookPath('line/custom')).toBe('/line/custom');
    expect(buildWebhookUrl('https://bot.example.com/', 'hooks/line')).toBe('https://bot.example.com/hooks/line');
    expect(DEFAULT_API_BASE_URL).toBe('https://api.line.me');
    expect(accountChatHref('line/main')).toBe('/scope/line/line%2Fmain');
  });

  it('sends plugin RPC params inside { data } and endpoint.test at top-level via apiFetch', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await callPluginRpc('line', 'endpoint-add', {
      id: 'line-main',
      values: { channelSecret: 's', channelAccessToken: 't' },
    });
    const pluginCallBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(pluginCallBody.type).toBe('plugin.line.endpoint-add');
    expect(pluginCallBody.data).toEqual({
      id: 'line-main',
      values: { channelSecret: 's', channelAccessToken: 't' },
    });

    await testLineEndpointConnection('line-main');
    const consoleCallBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(consoleCallBody).toMatchObject({
      type: 'endpoint.test',
      adapter: 'line',
      endpointKey: 'line-main',
    });
  });

  it('mounts cleanly with empty {} payloads (plugin-ui-audit empty-mount regression)', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderToString(React.createElement(LineWorkbenchPage, {}))).not.toThrow();

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(OnboardingGuidePanel, { i18n: noopI18n })),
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

    expect(LINE_DICTIONARY['LINE Messaging API 工作台']).toBe('LINE Messaging API Workbench');
  });

  it('compiles cleanly via TypeScriptClientBuilder and exposes static definePage metadata', async () => {
    const project = await mkdtemp(join(tmpdir(), 'zhin-line-page-build-'));
    tempDirs.push(project);
    const pageEntry = join(pagesDir, 'index.tsx');
    const source = await readFile(pageEntry, 'utf8');
    expect(extractPageMetadata(source, pageEntry)).toMatchObject({
      title: 'LINE',
      titleI18n: { en: 'LINE' },
      icon: 'MessageCircle',
      requiredPermissions: ['line:read'],
    });

    const builder = new TypeScriptClientBuilder({
      projectRoot: packageRoot,
      outDir: join(project, 'dist/client'),
      publicBase: '/assets/client',
    });
    const artifact = await builder.load<{ module: string; metadata: { title?: string } }>(pageEntry, {
      feature: 'zhin.page',
      owner: 'root/line',
      localName: 'index',
    });
    expect(artifact.module).toMatch(/^\/assets\/client\//u);
    expect(artifact.metadata.title).toBe('LINE');
    const compiled = await readFile(
      join(project, 'dist/client', artifact.module.split('/').pop() ?? ''),
      'utf8',
    );
    expect(compiled).not.toContain('createAdapterConsolePage');
  });

  it('passes console-ui ESLint rules and keeps keywords, crypto, and RPC hygiene', async () => {
    const entries = await readdir(pagesDir);
    const sources = await Promise.all(
      entries
        .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
        .map(async (file) => ({ file, code: await readFile(join(pagesDir, file), 'utf8') })),
    );

    expect(entries).not.toContain('index.ts');
    expect(entries).toContain('index.tsx');

    for (const { code } of sources) {
      expect(code).not.toContain('AdapterConsolePage');
      expect(code).not.toContain('createAdapterConsolePage');
      expect(code).not.toMatch(/\bMath\.random\b/u);
    }

    const workbenchCode = sources.find((s) => s.file === 'workbench.ts')?.code ?? '';
    expect(workbenchCode).toContain('res.text()');
    expect(workbenchCode).toContain('JSON.parse(');
    expect(workbenchCode).toContain('handleUnauthorized(');
    expect(workbenchCode).toContain('apiFetch(');
    expect(workbenchCode).toContain('resolvePluginId(');

    expect(meta.section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(meta.titleI18n?.en?.toLowerCase());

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
});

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
import emailDefinition from '../adapters/email/index.js';
import { createEmailConsoleRpc } from '../src/console.js';
import EmailWorkbenchPage, { meta } from '../pages/index/index.js';
import {
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
} from '../pages/index/AccountDialogs.js';
import { AccountList } from '../pages/index/AccountList.js';
import { ProviderPresetsPanel } from '../pages/index/ProviderPresetsPanel.js';
import {
  EMAIL_ADAPTER_KEY,
  EMAIL_DICTIONARY,
  EMAIL_LOG_LEVEL_VALUES,
  EMAIL_PROVIDER_PRESETS,
  accountChatHref,
  buildAccountViews,
  callPluginRpc,
  detectEmailPreset,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  testEmailEndpointConnection,
} from '../pages/index/workbench.js';

const packageRoot = existsSync(join(process.cwd(), 'plugins/adapters/email/pages/index'))
  ? join(process.cwd(), 'plugins/adapters/email')
  : process.cwd();
const pagesDir = join(packageRoot, 'pages/index');
const tempDirs: string[] = [];

const noopI18n = {
  locale: 'zh-CN' as const,
  t: (text: string, ...args: readonly unknown[]) =>
    text.replace(/\{(\d+)\}/gu, (_m, i) => String(args[Number(i)] ?? '')),
};

async function createEmailRpcFixture() {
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
    localName: 'email',
    source: '/fixture/email/adapters/email/index.ts',
    definition: emailDefinition,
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
  const rpc = createEmailConsoleRpc(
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

describe('email console workbench', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('preserves 5-level logLevel and commandPrefix via createEmailConsoleRpc', async () => {
    const fixture = await createEmailRpcFixture();
    try {
      const initialStatus = (await fixture.invoke('status')) as {
        fields: Array<{ key: string; options?: Array<{ value: string }> }>;
        runtime?: { mutableFields?: string[]; identityFields?: string[] };
      };
      const logField = initialStatus.fields.find((f) => f.key === 'logLevel');
      expect(logField?.options?.map((o) => o.value)).toEqual(['off', 'error', 'warn', 'info', 'debug']);
      expect(initialStatus.fields.some((f) => f.key === 'commandPrefix')).toBe(true);
      expect(initialStatus.runtime?.mutableFields).toEqual(expect.arrayContaining(['logLevel', 'commandPrefix']));

      await fixture.invoke('endpoint-add', {
        expectedGeneration: 1,
        expectedRevision: 0,
        id: 'feishu-mail',
        values: {
          'smtp.host': 'smtp.feishu.cn',
          'smtp.port': '465',
          'smtp.secure': 'true',
          'smtp.auth.user': 'bot@corp.example',
          'smtp.auth.pass': 'app-pass-1',
          'imap.host': 'imap.feishu.cn',
          'imap.port': '993',
          'imap.tls': 'true',
          'imap.user': 'bot@corp.example',
          'imap.password': 'app-pass-1',
          logLevel: 'info',
          commandPrefix: '!',
        },
      });
      const added = fixture.adapter.list()[0]!;
      await fixture.invoke('endpoint-update', {
        expectedGeneration: 1,
        expectedRevision: 1,
        instanceId: added.instanceId,
        values: {
          logLevel: 'debug',
          commandPrefix: '',
        },
      });
      expect(fixture.saved().endpoints[0]!.config).toMatchObject({
        id: 'feishu-mail',
        logLevel: 'debug',
        commandPrefix: '',
      });
    } finally {
      await fixture.stop();
    }
  });

  it('ships verified Gmail, Outlook, QQ, 163, and Feishu presets plus 5 log levels', () => {
    expect(EMAIL_PROVIDER_PRESETS.map((p) => p.id)).toEqual(['gmail', 'outlook', 'qq', '163', 'feishu']);
    for (const preset of EMAIL_PROVIDER_PRESETS) {
      expect(preset.smtpHost).toBeTruthy();
      expect(preset.smtpPort).toBeGreaterThan(0);
      expect(preset.imapHost).toBeTruthy();
      expect(preset.imapPort).toBeGreaterThan(0);
      expect(preset.authNote.length).toBeGreaterThan(10);
      expect(preset.authNoteEn.length).toBeGreaterThan(10);
    }
    expect(detectEmailPreset('smtp.qq.com', 'imap.qq.com')?.id).toBe('qq');
    expect(detectEmailPreset('smtp.office365.com', 'outlook.office365.com')).toMatchObject({
      id: 'outlook',
      smtpPort: 587,
      smtpSecure: false,
      imapPort: 993,
      imapTls: true,
    });
    expect(detectEmailPreset('smtp.feishu.cn', 'imap.feishu.cn')?.id).toBe('feishu');
    expect(EMAIL_LOG_LEVEL_VALUES).toEqual(['off', 'error', 'warn', 'info', 'debug']);
  });

  it('normalizes empty {} payloads, endpoint summaries, and account views defensively', () => {
    const empty = normalizeStatus({});
    expect(empty.adapterKey).toBe(EMAIL_ADAPTER_KEY);
    expect(empty.configured).toEqual([]);
    expect(normalizeEndpointSummaries(null)).toEqual([]);
    expect(normalizeDrift(undefined)).toEqual({ hasDrift: false, entries: [] });
    expect(buildAccountViews(empty, [])).toEqual([]);

    const status = normalizeStatus({
      adapterKey: 'email',
      configStore: true,
      canAdd: true,
      canRemove: true,
      configured: [
        {
          id: 'qq-bot',
          instanceId: 'inst-qq',
          values: {
            'smtp.host': 'smtp.qq.com',
            'smtp.port': '465',
            'smtp.secure': 'true',
            'smtp.auth.user': '10001@qq.com',
            'smtp.auth.pass': '••••••',
            'imap.host': 'imap.qq.com',
            'imap.port': '993',
            'imap.tls': 'true',
            'imap.user': '10001@qq.com',
            'imap.password': '••••••',
            'attachments.enabled': 'true',
            'attachments.downloadPath': './downloads/qq',
            logLevel: 'warn',
            commandPrefix: '/',
          },
        },
      ],
      runtime: {
        generation: 1,
        revision: 2,
        canManage: true,
        endpoints: [
          {
            endpointId: 'qq-bot',
            instanceId: 'inst-qq',
            started: true,
            admitted: true,
          },
        ],
      },
    });
    const summaries = normalizeEndpointSummaries({
      endpoints: [
        {
          adapter: 'email',
          name: 'qq-bot',
          status: 'online',
          phase: 'online',
          connected: true,
          transportLabel: 'IMAP Idle + SMTP',
          endpoint: { id: 'qq-bot', name: 'qq-bot' },
        },
        {
          adapter: 'line',
          name: 'ignored',
          status: 'online',
          connected: true,
        },
      ],
    });

    const accounts = buildAccountViews(status, summaries);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: 'qq-bot',
      smtpHost: 'smtp.qq.com',
      imapHost: 'imap.qq.com',
      attachmentsEnabled: true,
      attachmentsDownloadPath: './downloads/qq',
      logLevel: 'warn',
      commandPrefix: '/',
      online: true,
      running: true,
      phase: 'online',
    });
    expect(accounts[0]?.preset?.id).toBe('qq');
    expect(accountChatHref('mail/main')).toBe('/scope/email/mail%2Fmain');
  });

  it('sends plugin RPC params inside { data } and endpoint.test at top-level via apiFetch', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await callPluginRpc('email', 'endpoint-add', { id: 'mail1', values: { 'smtp.host': 'smtp.qq.com' } });
    const pluginCallBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(pluginCallBody.type).toBe('plugin.email.endpoint-add');
    expect(pluginCallBody.data).toEqual({ id: 'mail1', values: { 'smtp.host': 'smtp.qq.com' } });

    await testEmailEndpointConnection('mail1');
    const consoleCallBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(consoleCallBody).toMatchObject({
      type: 'endpoint.test',
      adapter: 'email',
      endpointKey: 'mail1',
    });
  });

  it('mounts cleanly with empty {} payloads (plugin-ui-audit empty-mount regression)', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderToString(React.createElement(EmailWorkbenchPage, {}))).not.toThrow();

    const emptyStatus = normalizeStatus({});
    const accounts = buildAccountViews(emptyStatus, []);
    expect(() =>
      renderToString(React.createElement(ProviderPresetsPanel, {
        canAdd: true,
        onApplyPreset: () => {},
        i18n: noopI18n,
      })),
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

    expect(EMAIL_DICTIONARY['Email (IMAP + SMTP) 工作台']).toBe('Email (IMAP + SMTP) Workbench');
  });

  it('compiles cleanly via TypeScriptClientBuilder and exposes static definePage metadata', async () => {
    const project = await mkdtemp(join(tmpdir(), 'zhin-email-page-build-'));
    tempDirs.push(project);
    const pageEntry = join(pagesDir, 'index.tsx');
    const source = await readFile(pageEntry, 'utf8');
    expect(extractPageMetadata(source, pageEntry)).toMatchObject({
      title: 'Email',
      titleI18n: { en: 'Email' },
      icon: 'Mail',
      requiredPermissions: ['email:read'],
    });

    const builder = new TypeScriptClientBuilder({
      projectRoot: packageRoot,
      outDir: join(project, 'dist/client'),
      publicBase: '/assets/client',
    });
    const artifact = await builder.load<{ module: string; metadata: { title?: string } }>(pageEntry, {
      feature: 'zhin.page',
      owner: 'root/email',
      localName: 'index',
    });
    expect(artifact.module).toMatch(/^\/assets\/client\//u);
    expect(artifact.metadata.title).toBe('Email');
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
      expect(code).not.toContain("from 'node:");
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

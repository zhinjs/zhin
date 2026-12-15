import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { classifyClass } from '@zhin.js/console-ui/tailwind-classes';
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
import { emailConsoleSpec } from '../src/console-spec.js';
import EmailWorkbenchPage, { meta } from '../pages/index/index.js';
import {
  AccountEditorDrawer,
  DeleteAccountDialog,
  EmailAccountForm,
  MigrationConfirmDialog,
} from '../pages/index/AccountDialogs.js';
import { ProviderPresetsPanel } from '../pages/index/ProviderPresetsPanel.js';
import {
  EMAIL_ADAPTER_KEY,
  EMAIL_DICTIONARY,
  EMAIL_LOG_LEVEL_VALUES,
  EMAIL_PROVIDER_PRESETS,
  accountChatHref,
  buildAccountViews,
  callPluginRpc,
  createEmailTranslator,
  detectEmailPreset,
  importEmailEndpoint,
  normalizeDrift,
  normalizeDriftReport,
  normalizeEndpointSummaries,
  normalizeStatus,
  testEmailEndpointConnection,
  writebackEmailEndpoints,
} from '../pages/index/workbench.js';

const packageRoot = existsSync(join(process.cwd(), 'plugins/adapters/email/pages/index'))
  ? join(process.cwd(), 'plugins/adapters/email')
  : process.cwd();
const pagesDir = join(packageRoot, 'pages/index');
const tempDirs: string[] = [];

const noopI18n = createEmailTranslator('zh-CN');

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
        React.createElement(EmailWorkbenchPage, props),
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

  it('normalizes empty {} payloads, drift reports, endpoint summaries, and account views defensively', () => {
    const empty = normalizeStatus({});
    expect(empty.adapterKey).toBe(EMAIL_ADAPTER_KEY);
    expect(empty.configured).toEqual([]);
    expect(normalizeEndpointSummaries(null)).toEqual([]);
    expect(normalizeDrift(undefined)).toEqual({ hasDrift: false, entries: [] });
    expect(normalizeDrift({ entries: [{ id: 'qq-yaml', kind: 'config_only' }] })).toEqual({
      hasDrift: true,
      entries: [{ id: 'qq-yaml', state: 'config_only' }],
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
      entries: [{ id: 'console-mail', kind: 'snapshot_only', origin: 'console' }],
    }).hasDivergence).toBe(false);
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
            canonicalId: 'email~qq-bot',
            desiredEnabled: true,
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
      canonicalId: 'email~qq-bot',
      desiredEnabled: true,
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

    await importEmailEndpoint('email', {
      id: 'mail1',
      start: true,
      expectedGeneration: 1,
      expectedRevision: 2,
      confirmMigration: true,
    });
    expect(JSON.parse(String((fetchMock.mock.calls[2]?.[1] as RequestInit).body))).toMatchObject({
      type: 'plugin.email.endpoint-import',
      data: { id: 'mail1', start: true, expectedGeneration: 1, expectedRevision: 2, confirmMigration: true },
    });

    await writebackEmailEndpoints('email', { ids: ['mail1'], expectedGeneration: 1 });
    expect(JSON.parse(String((fetchMock.mock.calls[3]?.[1] as RequestInit).body))).toMatchObject({
      type: 'plugin.email.endpoint-writeback',
      data: { ids: ['mail1'], expectedGeneration: 1 },
    });
  });

  it('mounts cleanly with empty {} and null payloads across all workbench primitives', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    expect(() => renderWorkbench({})).not.toThrow();

    for (const emptyProps of [
      { initialStatus: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderWorkbench(emptyProps);
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).not.toContain('data-slot="bot-rail-item"');
      assertNoNestedButtons(html);
      expect(findDuplicateVisibleTexts(html)).toEqual([]);
    }

    const emptyStatus = normalizeStatus({});
    expect(() =>
      renderToString(React.createElement(ProviderPresetsPanel, {
        canAdd: true,
        onApplyPreset: () => {},
        i18n: noopI18n,
      })),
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

    expect(EMAIL_DICTIONARY['Email (IMAP + SMTP) 工作台']).toBe('Email (IMAP + SMTP) Workbench');
  });

  it('renders populated mailboxes, BotRailItem, inline probe, 5 provider presets, and zero duplicate texts in zh-CN & en', () => {
    const populatedProps = {
      initialStatus: {
        adapterKey: 'email',
        displayName: 'Email',
        docsUrl: 'https://zhin.js.org/adapters/email',
        configStore: true,
        canAdd: true,
        canRemove: true,
        fields: emailConsoleSpec.fields,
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
          {
            id: 'feishu-mail',
            instanceId: 'inst-feishu',
            values: {
              'smtp.host': 'smtp.feishu.cn',
              'smtp.port': '465',
              'smtp.secure': 'true',
              'smtp.auth.user': 'bot@corp.example',
              'smtp.auth.pass': '${FEISHU_MAIL_PASS}',
              'imap.host': 'imap.feishu.cn',
              'imap.port': '993',
              'imap.tls': 'true',
              'imap.user': 'bot@corp.example',
              'imap.password': '${FEISHU_MAIL_PASS}',
              logLevel: 'info',
            },
          },
        ],
        runtime: {
          adapterId: 'email',
          generation: 3,
          revision: 9,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            { instanceId: 'inst-qq', canonicalId: 'email~qq-bot', endpointId: 'qq-bot', desiredEnabled: true, started: true, admitted: true },
            { instanceId: 'inst-feishu', canonicalId: 'email~feishu-mail', endpointId: 'feishu-mail', desiredEnabled: false, started: false, admitted: false },
          ],
        },
      },
      initialEndpoints: {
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
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'legacy-mail', kind: 'config_only', desiredEnabled: false }],
      },
      initialTestFeedback: {
        'qq-bot': {
          accountId: 'qq-bot',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 36,
          phase: 'online',
          transportState: 'idle',
          message: 'SMTP TLS & IMAP INBOX verified',
          testedAt: Date.now(),
        },
      },
    };

    const zhHtml = renderWorkbench(populatedProps, 'zh-CN');
    expect(zhHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(zhHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(zhHtml).not.toContain('data-slot="workbench-hero"');
    expect(zhHtml).not.toContain('data-slot="pipeline-flow"');
    expect(zhHtml).not.toContain('data-slot="master-detail-workbench"');
    expect(zhHtml).not.toContain('data-slot="bot-rail-item"');
    expect(zhHtml).toContain('role="switch"');
    expect(zhHtml).toContain('/scope/email/qq-bot');
    expect(zhHtml).toContain('36 ms');
    expect(zhHtml).toContain('SMTP TLS &amp; IMAP INBOX verified');
    expect(zhHtml).toContain('SSL/TLS');
    assertNoNestedButtons(zhHtml);
    expect(findDuplicateVisibleTexts(zhHtml)).toEqual([]);

    const zhGuideHtml = renderWorkbench({ ...populatedProps, initialTab: 'guide' }, 'zh-CN');
    expect(zhGuideHtml).toContain('常见邮箱服务商快捷预设与授权码指引');
    expect(zhGuideHtml).toContain('Gmail');
    expect(zhGuideHtml).toContain('Outlook');
    expect(zhGuideHtml).toContain('QQ 邮箱');
    expect(zhGuideHtml).toContain('163 邮箱');
    expect(zhGuideHtml).toContain('飞书企业邮');
    assertNoNestedButtons(zhGuideHtml);
    expect(findDuplicateVisibleTexts(zhGuideHtml)).toEqual([]);

    const enHtml = renderWorkbench({ ...populatedProps, localeOverride: 'en' }, 'en');
    expect(enHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(enHtml).toContain('Add Email Account');
    expect(enHtml).toContain('SMTP TLS &amp; IMAP INBOX verified');
    assertNoNestedButtons(enHtml);
    expect(findDuplicateVisibleTexts(enHtml)).toEqual([]);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(EmailAccountForm, {
          kind: 'add',
          status: normalizeStatus(populatedProps.initialStatus),
          onSubmit: async () => {},
          initialError: 'SMTP 授权码校验失败示例',
          i18n: noopI18n,
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('SMTP 授权码校验失败示例');
    assertNoNestedButtons(formHtml);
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
    expect(compiled).toContain('EmailWorkbenchPage');
  });

  it('passes console-ui ESLint rules, strict 4px spacing, and keeps keywords, crypto, and RPC hygiene', async () => {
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
      expect(code, file).not.toContain("from 'node:");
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

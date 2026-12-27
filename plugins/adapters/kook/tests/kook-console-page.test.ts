import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { classifyClass } from '@zhin.js/ui/tailwind-classes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rootPluginId } from 'zhin.js';
import { OwnedAdapterDirectory } from 'zhin.js/adapter';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import { extractPageMetadata } from '../../../../packages/console/pagemanager/src/client-build/static-metadata.js';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import definition from '../adapters/kook/index.js';
import { createKookConsoleRpc } from '../src/console.js';
import { KOOK_SDK_LOG_LEVELS } from '../src/sdk-logger.js';
import { prepareKookSubmission } from '../pages/index/kookApi.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(testDir, '..');
const repoRoot = path.resolve(pluginRoot, '../../..');
const consoleUiDir = path.join(repoRoot, 'packages/console/ui');
const pagesDir = path.join(pluginRoot, 'pages/index');
const require = createRequire(import.meta.url);

function resolveFirst(id: string): string {
  return require.resolve(id, {
    paths: [pluginRoot, repoRoot, consoleUiDir],
  });
}

async function renderPageVariantsInSingleBundle(pageEntry: string): Promise<{
  readonly noPropsHtml: string;
  readonly emptyObjHtml: string;
  readonly nullPropsHtml: string;
  readonly populatedHtml: string;
  readonly formHtml: string;
  readonly logLevelHtml: { readonly en: string; readonly zh: string; readonly enUntranslated: string };
}> {
  const esbuildPath = resolveFirst('esbuild');
  const esbuild = require(esbuildPath) as typeof import('esbuild');
  const reactDir = path.dirname(resolveFirst('react/package.json'));
  const reactDomDir = path.dirname(resolveFirst('react-dom/package.json'));
  const formEntry = path.join(path.dirname(pageEntry), 'KookAccountForm.tsx');

  const built = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { PageChromeProvider } from '@zhin.js/ui';
        import Page from ${JSON.stringify(pageEntry)};
        import { KookAccountForm } from ${JSON.stringify(formEntry)};

        export function renderVariants() {
          const wrap = (node: React.ReactElement) =>
            renderToStaticMarkup(React.createElement(PageChromeProvider, null, node));

          const populatedProps = {
            pluginIdOverride: 'kook',
            initialStatus: {
              adapterKey: 'kook',
              displayName: 'KOOK',
              canAdd: true,
              canRemove: true,
              configStore: true,
              fields: [
                { key: 'logLevel', type: 'string', options: [
                  { value: 'trace', label: '追踪 (trace)' },
                  { value: 'debug', label: '调试 (debug)' },
                  { value: 'info', label: '信息 (info)' },
                  { value: 'warn', label: '警告 (warn)' },
                  { value: 'error', label: '错误 (error)' },
                  { value: 'fatal', label: '致命 (fatal)' },
                  { value: 'silent', label: '静默 (silent)' },
                  { value: 'off', label: '关闭 (off)' },
                ] },
              ],
              configured: [
                {
                  id: 'kook-ws',
                  instanceId: 'inst-ws',
                  values: {
                    connection: 'websocket',
                    token: '••••••',
                    logLevel: 'trace',
                    commandPrefix: '#',
                    'apiProxy.port': '7890',
                    'streamProxy.port': '7891',
                    'streamProxy.serverName': 'gateway.kookapp.cn',
                  },
                },
                {
                  id: 'kook-hook',
                  instanceId: 'inst-hook',
                  values: {
                    connection: 'webhook',
                    token: '••••••',
                    verify_token: '••••••',
                    encrypt_key: '••••••',
                    webhookPath: '/kook/hook',
                    logLevel: 'warn',
                  },
                },
              ],
              runtime: {
                adapterId: 'kook',
                generation: 2,
                revision: 5,
                canManage: true,
                canMigrate: true,
                canUpdate: true,
                canReplace: true,
                needsMigration: false,
                mutableFields: ['token', 'logLevel'],
                identityFields: ['id'],
                endpoints: [
                  { instanceId: 'inst-ws', canonicalId: 'kook-ws', endpointId: 'kook-ws', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
                  { instanceId: 'inst-hook', canonicalId: 'kook-hook', endpointId: 'kook-hook', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
                ],
              },
            },
            initialEndpoints: {
              endpoints: [
                {
                  adapter: 'kook',
                  name: 'kook-ws',
                  status: 'online',
                  connected: true,
                  phase: 'online',
                  transportState: 'open',
                  messageStats: { sent: 12, received: 34 },
                  endpoint: { id: 'kook-ws', adapter: 'kook' },
                },
              ],
            },
            initialDrift: {
              authority: 'snapshot',
              canImport: true,
              canWriteback: true,
              hasDivergence: true,
              entries: [{ id: 'kook-yaml', kind: 'config_only' }],
            },
            initialTestFeedback: {
              'kook-ws': {
                connected: true,
                latencyMs: 18,
                message: 'KOOK Gateway OK',
                checkedAt: Date.now(),
              },
            },
          };

          const formProps = {
            editor: {
              mode: 'add',
              id: 'kook-new',
              values: { connection: 'webhook', webhookPath: '/kook/hook', logLevel: 'info' },
              originalValues: {},
              disablePrefix: false,
              baseGeneration: 1,
              baseRevision: 1,
            },
            error: 'Verify Token missing',
            locale: 'zh-CN',
            fieldLookup: new Map(),
            onSave: () => {},
            onCancel: () => {},
            onCopyUrl: () => {},
            onChange: () => {},
            t: (zh: string) => zh,
          };
          const formHtml = wrap(React.createElement(KookAccountForm, formProps));
          // Server options as the adapter console RPC returns them: labelI18n is a locale map.
          const renderLogLevel = (locale: string, option: object) => wrap(
            React.createElement(KookAccountForm, {
              ...formProps,
              locale,
              editor: { ...formProps.editor, values: { ...formProps.editor.values, logLevel: 'info' } },
              fieldLookup: new Map([['logLevel', { key: 'logLevel', options: [{ value: 'info', ...option }] }]]),
            }),
          );
          const translated = { label: '信息 (info，默认)', labelI18n: { en: 'Info (info, default)' } };
          const logLevelHtml = {
            en: renderLogLevel('en', translated),
            zh: renderLogLevel('zh-CN', translated),
            enUntranslated: renderLogLevel('en', { label: '信息 (info，默认)' }),
          };

          return {
            noPropsHtml: wrap(React.createElement(Page)),
            emptyObjHtml: wrap(React.createElement(Page, {})),
            nullPropsHtml: wrap(React.createElement(Page, null)),
            populatedHtml: wrap(React.createElement(Page, populatedProps)),
            formHtml,
            logLevelHtml,
          };
        }
      `,
      resolveDir: path.dirname(pageEntry),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
    nodePaths: [
      path.join(pluginRoot, 'node_modules'),
      path.join(repoRoot, 'node_modules'),
      path.join(consoleUiDir, 'node_modules'),
    ],
    alias: {
      react: reactDir,
      'react-dom': reactDomDir,
    },
    logLevel: 'silent',
  });

  const code = built.outputFiles?.[0]?.text ?? '';
  const mod: { exports: { renderVariants?: () => ReturnType<typeof renderPageVariantsInSingleBundle> extends Promise<infer R> ? R : never } } = { exports: {} };
  const contextRequire = createRequire(pageEntry);
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) { ${code} \n})`,
    { filename: `${pageEntry}.render.cjs` },
  ) as (
    exports: unknown,
    require: NodeRequire,
    module: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;
  fn(mod.exports, contextRequire, mod, pageEntry, path.dirname(pageEntry));
  return mod.exports.renderVariants!();
}

function findDuplicateVisibleLongText(html: string): [string, number][] {
  const textChunks: string[] = [];
  const skippedTags = new Set(['style', 'code', 'pre']);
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

async function bundleAndLoadModule<T = Record<string, unknown>>(entryFile: string): Promise<T> {
  const esbuildPath = resolveFirst('esbuild');
  const esbuild = require(esbuildPath) as typeof import('esbuild');
  const reactDir = path.dirname(resolveFirst('react/package.json'));
  const reactDomDir = path.dirname(resolveFirst('react-dom/package.json'));

  const built = await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
    nodePaths: [
      path.join(pluginRoot, 'node_modules'),
      path.join(repoRoot, 'node_modules'),
      path.join(consoleUiDir, 'node_modules'),
    ],
    alias: {
      react: reactDir,
      'react-dom': reactDomDir,
    },
    logLevel: 'silent',
  });

  const code = built.outputFiles?.[0]?.text ?? '';
  const mod: { exports: unknown } = { exports: {} };
  const contextRequire = createRequire(entryFile);
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) { ${code} \n})`,
    { filename: entryFile },
  ) as (
    exports: unknown,
    require: NodeRequire,
    module: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;
  fn(mod.exports, contextRequire, mod, entryFile, path.dirname(entryFile));
  return mod.exports as T;
}

const fixtures: Awaited<ReturnType<typeof createAdapterHarness>>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(fixtures.splice(0).map((item) => item.stop()));
});

describe('KOOK custom TSX console workbench', () => {
  it('replaces legacy index.ts with standalone TSX page meeting keywords and UI rules', async () => {
    const files = await readdir(pagesDir);
    expect(files).not.toContain('index.ts');
    expect(files).toContain('index.tsx');

    const indexSource = await readFile(path.join(pagesDir, 'index.tsx'), 'utf8');
    expect(indexSource).not.toContain('createAdapterConsolePage');
    expect(indexSource).not.toContain('AdapterConsolePage');

    const meta = extractPageMetadata(indexSource, path.join(pagesDir, 'index.tsx'));
    expect(meta).toMatchObject({
      title: 'KOOK',
      titleI18n: { en: 'KOOK' },
      requiredPermissions: ['kook:read'],
    });
    expect(meta?.section).toBeUndefined();
    const keywords = meta?.keywords as Record<string, string[]>;
    expect(keywords['zh-CN']?.length).toBeGreaterThan(0);
    expect(keywords.en?.length).toBeGreaterThan(0);
    expect(keywords['zh-CN']).not.toContain('KOOK');
    expect(keywords.en).not.toContain('KOOK');

    const combined = (
      await Promise.all(
        files
          .filter((name) => /\.(ts|tsx)$/u.test(name))
          .map((name) => readFile(path.join(pagesDir, name), 'utf8')),
      )
    ).join('\n');

    expect(combined).not.toContain('Math.random');
    expect(combined).toContain('getRandomValues');
    expect(combined).toContain('res.text()');
    expect(combined).toContain('JSON.parse');
    expect(combined).toContain('handleUnauthorized');
    expect(combined).toContain('resolvePluginId');
    expect(combined).toContain('useCurrentLocale');
    expect(combined).toContain('/scope/kook/');
    expect(combined).toContain('WorkbenchDrawer');
    expect(combined).toContain('AdapterWorkbenchShell');
    expect(combined).toContain('AdapterAccountCard');
    expect(combined).toContain('AdapterEmptyGuide');
    expect(combined).not.toContain('WorkbenchHero');
    expect(combined).not.toContain('PipelineFlow');
    expect(combined).not.toContain('MasterDetailWorkbench');
    expect(combined).not.toContain('BotRailItem');
    expect(combined).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);

    for (const name of files.filter((f) => f.endsWith('.tsx'))) {
      const code = await readFile(path.join(pagesDir, name), 'utf8');
      for (const match of code.matchAll(/className="([^"]+)"/gu)) {
        for (const cls of match[1]!.split(/\s+/u).filter(Boolean)) {
          expect(classifyClass(cls), `${name}:${cls}`).toBeNull();
        }
      }
    }

    const uiAudit = checkPluginPageUi(pluginRoot);
    expect(uiAudit.findings).toEqual([]);
    expect(uiAudit.directiveProblems).toEqual([]);
  });

  it('mounts cleanly for empty/null props and renders soft-card AdapterWorkbenchShell, AdapterAccountCard, AdapterEmptyGuide, 8-level logs & proxies', async () => {
    const { noPropsHtml, emptyObjHtml, nullPropsHtml, populatedHtml, formHtml, logLevelHtml } =
      await renderPageVariantsInSingleBundle(path.join(pagesDir, 'index.tsx'));

    for (const html of [noPropsHtml, emptyObjHtml, nullPropsHtml]) {
      expect(html).toContain('KOOK');
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).not.toContain('data-slot="bot-rail-item"');
      expect(html).toContain('WebSocket');
      expect(html).toContain('Webhook');
      expect(html).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
      expect(findDuplicateVisibleLongText(html)).toEqual([]);
    }

    expect(populatedHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(populatedHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(populatedHtml).not.toContain('data-slot="workbench-hero"');
    expect(populatedHtml).not.toContain('data-slot="pipeline-flow"');
    expect(populatedHtml).not.toContain('data-slot="master-detail-workbench"');
    expect(populatedHtml).not.toContain('data-slot="bot-rail-item"');
    expect(populatedHtml).toContain('tabular-nums');
    expect(populatedHtml).toContain('kook-ws');
    expect(populatedHtml).toContain('kook-hook');
    expect(populatedHtml).toContain('role="switch"');
    expect(populatedHtml).toContain('/scope/kook/kook-ws');
    expect(populatedHtml).toContain('KOOK Gateway OK');
    expect(populatedHtml).toContain('18');
    expect(populatedHtml).toContain('127.0.0.1:7890');
    expect(populatedHtml).toContain('127.0.0.1:7891');
    for (const lv of KOOK_SDK_LOG_LEVELS) {
      expect(populatedHtml).toContain(lv);
    }
    expect(populatedHtml).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
    expect(findDuplicateVisibleLongText(populatedHtml)).toEqual([]);

    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('Verify Token missing');
    expect(formHtml).toContain('console-touch');

    const trigger = (html: string) => html.match(/<button[^>]*id="kook-field-logLevel"[^>]*>.*?<\/button>/su)?.[0];
    expect(trigger(logLevelHtml.en)).toContain('Info (info, default)');
    expect(trigger(logLevelHtml.zh)).toContain('信息 (info，默认)');
    expect(trigger(logLevelHtml.enUntranslated)).toContain('信息 (info，默认)');
  });

  it('defensively normalizes {} status, handles 401/non-JSON responses, generates CSPRNG secrets, and validates forms', async () => {
    const api = await bundleAndLoadModule<{
      normalizeKookStatus: (raw: unknown) => {
        adapterKey: string;
        fields: unknown[];
        running: unknown[];
        configured: unknown[];
        actions: unknown[];
      };
      normalizeEndpointSummaries: (raw: unknown) => unknown[];
      generateCryptoSecret: (len?: number) => string;
      buildWebhookPreviewUrl: (path?: string) => string;
      kookScopeHref: (id: string) => string;
      prepareKookSubmission: (input: {
        isEdit: boolean;
        isReplace: boolean;
        id: string;
        values: Record<string, string>;
        originalValues?: Record<string, string>;
        disablePrefix: boolean;
        t: (zh: string) => string;
      }) => { ok: boolean; values?: Record<string, string>; error?: string };
      callKookPluginRpc: <T>(pluginId: string, method: string, data?: Record<string, unknown>) => Promise<T>;
    }>(path.join(pagesDir, 'kookApi.ts'));

    const emptyStatus = api.normalizeKookStatus({});
    expect(emptyStatus).toMatchObject({
      adapterKey: 'kook',
      fields: [],
      running: [],
      configured: [],
      actions: [],
    });
    expect(api.normalizeEndpointSummaries(null)).toEqual([]);

    const secretA = api.generateCryptoSecret(16);
    const secretB = api.generateCryptoSecret(16);
    expect(secretA).toMatch(/^[0-9a-f]{32}$/u);
    expect(secretA).not.toBe(secretB);

    expect(api.buildWebhookPreviewUrl('hooks/kook')).toContain('/hooks/kook');
    expect(api.kookScopeHref('kook/bot#1')).toBe('/scope/kook/kook%2Fbot%231');

    const t = (zh: string) => zh;
    // Webhook add requires verify_token
    expect(api.prepareKookSubmission({
      isEdit: false,
      isReplace: false,
      id: 'k-1',
      values: { connection: 'webhook', token: '1/tok' },
      disablePrefix: false,
      t,
    })).toEqual({ ok: false, error: 'Webhook 模式必须填写 Verify Token。' });

    // Add with 8-level logLevel, prefix, and streamProxy auto-serverName
    expect(api.prepareKookSubmission({
      isEdit: false,
      isReplace: false,
      id: 'k-1',
      values: {
        connection: 'websocket',
        token: '1/tok',
        logLevel: 'debug',
        commandPrefix: '#',
        'streamProxy.port': '7890',
      },
      disablePrefix: false,
      t,
    })).toEqual({
      ok: true,
      values: {
        connection: 'websocket',
        token: '1/tok',
        logLevel: 'debug',
        commandPrefix: '#',
        'streamProxy.port': '7890',
        'streamProxy.serverName': 'gateway.kookapp.cn',
      },
    });

    // Edit diffs unchanged values & disables commandPrefix cleanly
    expect(api.prepareKookSubmission({
      isEdit: true,
      isReplace: false,
      id: 'k-1',
      values: {
        connection: 'websocket',
        logLevel: 'warn',
        timeout: '10000',
        token: '',
      },
      originalValues: {
        connection: 'websocket',
        logLevel: 'info',
        timeout: '10000',
        commandPrefix: '#',
        token: '••••••',
      },
      disablePrefix: true,
      t,
    })).toEqual({
      ok: true,
      values: {
        logLevel: 'warn',
        commandPrefix: '',
      },
    });

    // Verify 401 calls handleUnauthorized and invalid JSON error text does not crash
    const authEvents: string[] = [];
    const origFetch = globalThis.fetch;
    const origWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { origin: 'http://127.0.0.1:8086' },
      dispatchEvent: (evt: Event) => {
        authEvents.push(evt.type);
        return true;
      },
    };
    try {
      globalThis.fetch = vi.fn(async () => new Response('Bad Gateway HTML', { status: 502 })) as typeof fetch;
      await expect(api.callKookPluginRpc('kook', 'status')).rejects.toThrow('HTTP 502');

      globalThis.fetch = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as typeof fetch;
      await expect(api.callKookPluginRpc('kook', 'status')).rejects.toThrow('Unauthorized');
      expect(authEvents).toContain('zhin:auth-required');
    } finally {
      globalThis.fetch = origFetch;
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  it('preserves KOOK backend Console RPC compatibility including 8 logLevels and commandPrefix', async () => {
    const repository = new MemoryDesiredRepository();
    const runtime = await createAdapterHarness(definition, {}, { name: 'kook', repository });
    fixtures.push(runtime);
    await runtime.start();
    runtime.open();

    const rpc = createKookConsoleRpc(() => ({}));
    expect(rpc.methods.get('status')).toBeDefined();
    expect(rpc.methods.get('endpoint-add')).toBeDefined();
    expect(rpc.methods.get('endpoint-update')).toBeDefined();
    expect(rpc.methods.get('endpoint-start')).toBeDefined();
    expect(rpc.methods.get('endpoint-stop')).toBeDefined();
    expect(rpc.methods.get('endpoint-remove')).toBeDefined();
    expect(rpc.methods.get('endpoint-replace')).toBeDefined();

    const callCtx = {
      runtime: {
        owner: rootPluginId(),
        generation: 1,
        operator: true,
        project: () => new OwnedAdapterDirectory(runtime.index, rootPluginId()),
      },
      signal: new AbortController().signal,
    } as never;

    const statusBefore = await rpc.methods.get('status')!.handler({}, callCtx) as {
      fields: Array<{ key: string; options?: Array<{ value: string }> }>;
      runtime: { generation: number; revision: number | null };
    };
    const logField = statusBefore.fields.find((f) => f.key === 'logLevel');
    expect(logField?.options?.map((o) => o.value)).toEqual([...KOOK_SDK_LOG_LEVELS]);
    expect(statusBefore.fields.some((f) => f.key === 'commandPrefix')).toBe(true);

    const added = await rpc.methods.get('endpoint-add')!.handler({
      id: 'kook-bot',
      values: { token: '1/secret', connection: 'websocket', logLevel: 'trace', commandPrefix: '#' },
      expectedGeneration: statusBefore.runtime.generation,
      expectedRevision: statusBefore.runtime.revision,
    }, callCtx) as { saved: boolean; runtime: { revision: number; endpoints: Array<{ instanceId: string }> } };
    expect(added.saved).toBe(true);

    const statusAfter = await rpc.methods.get('status')!.handler({}, callCtx) as {
      configured: Array<{ id: string; values: Record<string, string> }>;
    };
    expect(statusAfter.configured[0]).toMatchObject({
      id: 'kook-bot',
      values: {
        token: '••••••',
        connection: 'websocket',
        logLevel: 'trace',
        commandPrefix: '#',
      },
    });
  });

  it('allows blank or masked secrets during KOOK endpoint-replace submission while requiring token on add', () => {
    const t = (zh: string) => zh;
    const addMissing = prepareKookSubmission({
      isEdit: false,
      isReplace: false,
      id: 'kook-new',
      values: { connection: 'websocket', token: '' },
      disablePrefix: false,
      t,
    });
    expect(addMissing.ok).toBe(false);

    const replaceBlankSecrets = prepareKookSubmission({
      isEdit: true,
      isReplace: true,
      id: 'kook-renamed',
      values: {
        connection: 'webhook',
        token: '',
        verify_token: '••••••',
        encrypt_key: '',
        webhookPath: '/kook/renamed',
      },
      originalValues: {
        connection: 'webhook',
        token: '••••••',
        verify_token: '••••••',
        encrypt_key: '••••••',
      },
      disablePrefix: false,
      t,
    });
    expect(replaceBlankSecrets).toEqual({
      ok: true,
      values: {
        connection: 'webhook',
        webhookPath: '/kook/renamed',
      },
    });
  });
});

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
import definition from '../adapters/discord/index.js';
import { createDiscordConsoleRpc } from '../src/console.js';
import { discordConsoleSpec } from '../src/console-spec.js';
import { parseDiscordIntentsInput, resolveDiscordConfig } from '../src/protocol.js';
import { DISCORD_SDK_LOG_LEVELS } from '../src/sdk-logger.js';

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
  const formEntry = path.join(path.dirname(pageEntry), 'DiscordAccountForm.tsx');

  const built = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { PageChromeProvider } from '@zhin.js/ui';
        import Page from ${JSON.stringify(pageEntry)};
        import { DiscordAccountForm } from ${JSON.stringify(formEntry)};

        export function renderVariants() {
          const wrap = (node: React.ReactElement) =>
            renderToStaticMarkup(React.createElement(PageChromeProvider, null, node));

          const populatedProps = {
            pluginIdOverride: 'discord',
            initialStatus: {
              adapterKey: 'discord',
              displayName: 'Discord',
              canAdd: true,
              canRemove: true,
              configStore: true,
              fields: [
                { key: 'logLevel', type: 'string', options: [
                  { value: 'off', label: '关闭 (off)' },
                  { value: 'error', label: '错误 (error)' },
                  { value: 'warn', label: '警告 (warn)' },
                  { value: 'debug', label: '调试 (debug)' },
                ] },
              ],
              configured: [
                {
                  id: 'dc-gw',
                  instanceId: 'inst-gw',
                  values: {
                    connection: 'gateway',
                    token: '••••••',
                    applicationId: '123456789012345678',
                    intents: '1,512,32768,4096',
                    logLevel: 'debug',
                    commandPrefix: '/',
                    'restApiProxy.port': '7890',
                  },
                },
                {
                  id: 'dc-hook',
                  instanceId: 'inst-hook',
                  values: {
                    connection: 'interactions',
                    token: '••••••',
                    applicationId: '987654321098765432',
                    publicKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                    interactionsPath: '/discord/interactions',
                    logLevel: 'warn',
                  },
                },
              ],
              runtime: {
                adapterId: 'discord',
                generation: 2,
                revision: 4,
                canManage: true,
                canMigrate: true,
                canUpdate: true,
                canReplace: true,
                needsMigration: false,
                mutableFields: ['token', 'intents', 'logLevel'],
                identityFields: ['id', 'applicationId'],
                endpoints: [
                  { instanceId: 'inst-gw', canonicalId: 'dc-gw', endpointId: 'dc-gw', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
                  { instanceId: 'inst-hook', canonicalId: 'dc-hook', endpointId: 'dc-hook', revision: 1, desiredEnabled: false, epoch: 1, started: false, admitted: false },
                ],
              },
            },
            initialEndpoints: {
              endpoints: [
                {
                  adapter: 'discord',
                  name: 'dc-gw',
                  status: 'online',
                  connected: true,
                  phase: 'online',
                  transportState: 'open',
                  messageStats: { sent: 21, received: 55 },
                  endpoint: { id: 'dc-gw', adapter: 'discord' },
                },
              ],
            },
            initialDrift: {
              authority: 'snapshot',
              canImport: true,
              canWriteback: true,
              hasDivergence: true,
              entries: [{ id: 'dc-yaml', kind: 'config_only' }],
            },
            initialTestFeedback: {
              'dc-gw': {
                connected: true,
                latencyMs: 24,
                message: 'Discord Gateway Ready',
                checkedAt: Date.now(),
              },
            },
          };

          const formProps = {
            editor: {
              mode: 'add',
              id: 'dc-new',
              values: { connection: 'interactions', interactionsPath: '/discord/interactions', logLevel: 'warn' },
              originalValues: {},
              disablePrefix: false,
              baseGeneration: 1,
              baseRevision: 1,
            },
            editorReplacing: false,
            editorError: 'Invalid Public Key',
            locale: 'zh-CN',
            fieldLookup: new Map(),
            onCopy: () => {},
            onChange: () => {},
            t: (zh: string) => zh,
          };
          const formHtml = wrap(React.createElement(DiscordAccountForm, formProps));
          // Server options as the adapter console RPC returns them: labelI18n is a locale map.
          const renderLogLevel = (locale: string, option: object) => wrap(
            React.createElement(DiscordAccountForm, {
              ...formProps,
              locale,
              editor: { ...formProps.editor, values: { ...formProps.editor.values, logLevel: 'warn' } },
              fieldLookup: new Map([['logLevel', { key: 'logLevel', options: [{ value: 'warn', ...option }] }]]),
            }),
          );
          const translated = { label: '警告 (warn，默认)', labelI18n: { en: 'Warn (warn, default)' } };
          const logLevelHtml = {
            en: renderLogLevel('en', translated),
            zh: renderLogLevel('zh-CN', translated),
            enUntranslated: renderLogLevel('en', { label: '警告 (warn，默认)' }),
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

describe('Discord custom TSX console workbench', () => {
  it('replaces legacy index.ts with standalone TSX page meeting keywords and UI rules', async () => {
    const files = await readdir(pagesDir);
    expect(files).not.toContain('index.ts');
    expect(files).toContain('index.tsx');

    const indexSource = await readFile(path.join(pagesDir, 'index.tsx'), 'utf8');
    expect(indexSource).not.toContain('createAdapterConsolePage');
    expect(indexSource).not.toContain('AdapterConsolePage');

    const meta = extractPageMetadata(indexSource, path.join(pagesDir, 'index.tsx'));
    expect(meta).toMatchObject({
      title: 'Discord',
      titleI18n: { en: 'Discord' },
      requiredPermissions: ['discord:read'],
    });
    expect(meta?.section).toBeUndefined();
    const keywords = meta?.keywords as Record<string, string[]>;
    expect(keywords['zh-CN']?.length).toBeGreaterThan(0);
    expect(keywords.en?.length).toBeGreaterThan(0);
    expect(keywords['zh-CN']).not.toContain('Discord');
    expect(keywords.en).not.toContain('Discord');

    const combined = (
      await Promise.all(
        files
          .filter((name) => /\.(ts|tsx)$/u.test(name))
          .map((name) => readFile(path.join(pagesDir, name), 'utf8')),
      )
    ).join('\n');

    expect(combined).not.toContain('Math.random');
    expect(combined).toContain('res.text()');
    expect(combined).toContain('JSON.parse');
    expect(combined).toContain('handleUnauthorized');
    expect(combined).toContain('resolvePluginId');
    expect(combined).toContain('useTranslations');
    expect(combined).toContain('/scope/discord/');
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

  it('mounts cleanly for empty/null props and renders AdapterWorkbenchShell, AdapterAccountCard, AdapterEmptyGuide, Intents matrix & OAuth2 builder', async () => {
    const { noPropsHtml, emptyObjHtml, nullPropsHtml, populatedHtml, formHtml, logLevelHtml } =
      await renderPageVariantsInSingleBundle(path.join(pagesDir, 'index.tsx'));

    for (const html of [noPropsHtml, emptyObjHtml, nullPropsHtml]) {
      expect(html).toContain('Discord');
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-workbench-topbar"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).not.toContain('data-slot="workbench-hero"');
      expect(html).not.toContain('data-slot="pipeline-flow"');
      expect(html).not.toContain('data-slot="master-detail-workbench"');
      expect(html).toContain('MESSAGE CONTENT INTENT');
      expect(html).toContain('OAuth2');
      expect(html).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
      expect(findDuplicateVisibleLongText(html)).toEqual([]);
    }

    expect(populatedHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(populatedHtml).toContain('data-slot="adapter-account-grid"');
    expect(populatedHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(populatedHtml).not.toContain('data-slot="workbench-hero"');
    expect(populatedHtml).not.toContain('data-slot="pipeline-flow"');
    expect(populatedHtml).toContain('tabular-nums');
    expect(populatedHtml).toContain('dc-gw');
    expect(populatedHtml).toContain('dc-hook');
    expect(populatedHtml).toContain('role="switch"');
    expect(populatedHtml).toContain('/scope/discord/dc-gw');
    expect(populatedHtml).toContain('Discord Gateway Ready');
    expect(populatedHtml).toContain('24');
    expect(populatedHtml).toContain('GUILDS');
    expect(populatedHtml).toContain('MESSAGE_CONTENT');
    expect(populatedHtml).toContain('OAuth2');
    expect(populatedHtml).toContain('https://discord.com/oauth2/authorize');
    expect(populatedHtml).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);
    expect(findDuplicateVisibleLongText(populatedHtml)).toEqual([]);

    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('Invalid Public Key');
    expect(formHtml).toContain('console-touch');

    const trigger = (html: string) => html.match(/<button[^>]*id="discord-field-logLevel"[^>]*>.*?<\/button>/su)?.[0];
    expect(trigger(logLevelHtml.en)).toContain('Warn (warn, default)');
    expect(trigger(logLevelHtml.zh)).toContain('警告 (warn，默认)');
    expect(trigger(logLevelHtml.enUntranslated)).toContain('警告 (warn，默认)');
  });

  it('normalizes {} status, builds OAuth2 invite URLs, parses intents, and handles 401/non-JSON responses', async () => {
    const api = await bundleAndLoadModule<{
      normalizeDiscordStatus: (raw: unknown) => {
        adapterKey: string;
        fields: unknown[];
        running: unknown[];
        configured: unknown[];
        actions: unknown[];
      };
      buildDiscordInviteUrl: (opts: {
        applicationId: string;
        preset: 'standard' | 'minimal' | 'admin';
        includeSlashCommands: boolean;
      }) => { url: string; hasValidClientId: boolean };
      parseIntentBitsText: (raw?: string) => number[];
      discordScopeHref: (id: string) => string;
      prepareDiscordSubmission: (input: {
        isEdit: boolean;
        isReplace: boolean;
        id: string;
        values: Record<string, string>;
        originalValues?: Record<string, string>;
        disablePrefix: boolean;
        t: (zh: string) => string;
      }) => { ok: boolean; values?: Record<string, string>; error?: string };
      callDiscordPluginRpc: <T>(pluginId: string, method: string, data?: Record<string, unknown>) => Promise<T>;
    }>(path.join(pagesDir, 'discordApi.ts'));

    expect(api.normalizeDiscordStatus({})).toMatchObject({
      adapterKey: 'discord',
      fields: [],
      running: [],
      configured: [],
      actions: [],
    });

    const invalidInvite = api.buildDiscordInviteUrl({
      applicationId: 'bad-id',
      preset: 'standard',
      includeSlashCommands: true,
    });
    expect(invalidInvite.hasValidClientId).toBe(false);
    expect(invalidInvite.url).toContain('client_id=YOUR_APPLICATION_ID');

    const validInvite = api.buildDiscordInviteUrl({
      applicationId: '123456789012345678',
      preset: 'admin',
      includeSlashCommands: true,
    });
    expect(validInvite.hasValidClientId).toBe(true);
    expect(validInvite.url).toBe(
      'https://discord.com/oauth2/authorize?client_id=123456789012345678&permissions=8&scope=bot%20applications.commands',
    );

    expect(api.parseIntentBitsText('[1, 512, 32768]')).toEqual([1, 512, 32768]);
    expect(api.parseIntentBitsText('1,512,32768,512')).toEqual([1, 512, 32768]);
    expect(api.discordScopeHref('dc-bot')).toBe('/scope/discord/dc-bot');

    const t = (zh: string) => zh;
    // Interactions requires valid publicKey and rejects restApiProxy
    expect(api.prepareDiscordSubmission({
      isEdit: false,
      isReplace: false,
      id: 'dc-1',
      values: { connection: 'interactions', token: 'tok', applicationId: '123456789012345678', publicKey: 'short' },
      disablePrefix: false,
      t,
    })).toEqual({ ok: false, error: 'Public Key 应为 64 位十六进制字符串。' });

    expect(api.prepareDiscordSubmission({
      isEdit: false,
      isReplace: false,
      id: 'dc-1',
      values: {
        connection: 'gateway',
        token: 'tok',
        intents: '1, 512, 32768',
        logLevel: 'debug',
        commandPrefix: '/',
        'restApiProxy.port': '7890',
        gatewayFaultProxyUrl: 'ws://127.0.0.1:7891',
      },
      disablePrefix: false,
      t,
    })).toEqual({
      ok: true,
      values: {
        connection: 'gateway',
        token: 'tok',
        intents: '1,512,32768',
        logLevel: 'debug',
        commandPrefix: '/',
        'restApiProxy.port': '7890',
        gatewayFaultProxyUrl: 'ws://127.0.0.1:7891',
      },
    });

    // Edit clears custom intents and disables prefix cleanly
    expect(api.prepareDiscordSubmission({
      isEdit: true,
      isReplace: false,
      id: 'dc-1',
      values: {
        connection: 'gateway',
        intents: '',
        logLevel: 'error',
        token: '',
      },
      originalValues: {
        connection: 'gateway',
        intents: '[1,512,32768]',
        logLevel: 'warn',
        commandPrefix: '/',
        token: '••••••',
      },
      disablePrefix: true,
      t,
    })).toEqual({
      ok: true,
      values: {
        intents: '',
        logLevel: 'error',
        commandPrefix: '',
      },
    });

    // Replace allows blank token and publicKey so backend inheritSecretFields reuses saved secrets
    expect(api.prepareDiscordSubmission({
      isEdit: true,
      isReplace: true,
      id: 'dc-renamed',
      values: {
        connection: 'interactions',
        applicationId: '123456789012345678',
        token: '',
        publicKey: '',
        interactionsPath: '/discord/interactions',
        logLevel: 'warn',
      },
      originalValues: {
        connection: 'interactions',
        applicationId: '123456789012345678',
        token: '••••••',
        publicKey: '••••••',
        interactionsPath: '/discord/interactions',
        logLevel: 'warn',
      },
      disablePrefix: false,
      t,
    })).toEqual({
      ok: true,
      values: {
        connection: 'interactions',
        applicationId: '123456789012345678',
        interactionsPath: '/discord/interactions',
        logLevel: 'warn',
      },
    });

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
      globalThis.fetch = vi.fn(async () => new Response('Gateway Timeout', { status: 504 })) as typeof fetch;
      await expect(api.callDiscordPluginRpc('discord', 'status')).rejects.toThrow('HTTP 504');

      globalThis.fetch = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as typeof fetch;
      await expect(api.callDiscordPluginRpc('discord', 'status')).rejects.toThrow('Unauthorized');
      expect(authEvents).toContain('zhin:auth-required');
    } finally {
      globalThis.fetch = origFetch;
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  it('normalizes intents strings from Console RPC cleanly while preserving YAML number[] compatibility', async () => {
    expect(parseDiscordIntentsInput('1, 512, 32768')).toEqual([1, 512, 32768]);
    expect(parseDiscordIntentsInput('[1, 512, 32768]')).toEqual([1, 512, 32768]);
    expect(parseDiscordIntentsInput('')).toBeUndefined();
    expect(resolveDiscordConfig({ id: 'dc-1', token: 'tok', intents: '1,512' as never }).connection).toBe('gateway');
    expect(() => parseDiscordIntentsInput('not-an-int')).toThrow(/intent/iu);

    const repository = new MemoryDesiredRepository();
    const runtime = await createAdapterHarness(definition, {}, { name: 'discord', repository });
    fixtures.push(runtime);
    await runtime.start();
    runtime.open();

    const rpc = createDiscordConsoleRpc(() => ({}));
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
    expect(logField?.options?.map((o) => o.value)).toEqual([...DISCORD_SDK_LOG_LEVELS]);
    expect(statusBefore.fields.some((f) => f.key === 'commandPrefix')).toBe(true);
    expect(statusBefore.fields.some((f) => f.key === 'intents')).toBe(true);

    const added = await rpc.methods.get('endpoint-add')!.handler({
      id: 'dc-main',
      values: { token: 'bot-tok', connection: 'gateway', intents: '1,512,32768', logLevel: 'debug', commandPrefix: '/' },
      expectedGeneration: statusBefore.runtime.generation,
      expectedRevision: statusBefore.runtime.revision,
    }, callCtx) as { saved: boolean; runtime: { generation: number; revision: number; endpoints: Array<{ instanceId: string }> } };
    expect(added.saved).toBe(true);
    expect(repository.snapshot?.endpoints[0]?.config).toMatchObject({
      id: 'dc-main',
      intents: [1, 512, 32768],
      logLevel: 'debug',
      commandPrefix: '/',
    });

    const instanceId = added.runtime.endpoints[0]!.instanceId;
    const statusMid = await rpc.methods.get('status')!.handler({}, callCtx) as {
      configured: Array<{ id: string; values: Record<string, string> }>;
      runtime: { generation: number; revision: number };
    };
    expect(statusMid.configured[0]?.values).toMatchObject({
      token: '••••••',
      intents: '[1,512,32768]',
      logLevel: 'debug',
      commandPrefix: '/',
    });

    // Clear intents via partial update -> resets to default (omitted)
    await rpc.methods.get('endpoint-update')!.handler({
      instanceId,
      values: { intents: '', commandPrefix: '' },
      expectedGeneration: statusMid.runtime.generation,
      expectedRevision: statusMid.runtime.revision,
    }, callCtx);
    expect(repository.snapshot?.endpoints[0]?.config.intents).toBeUndefined();
    expect(repository.snapshot?.endpoints[0]?.config.commandPrefix).toBe('');

    // Invalid intents returns invalid_input via AdapterManagementError
    const statusAfterClear = await rpc.methods.get('status')!.handler({}, callCtx) as {
      runtime: { generation: number; revision: number };
    };
    await expect(
      rpc.methods.get('endpoint-update')!.handler({
        instanceId,
        values: { intents: 'invalid_bit' },
        expectedGeneration: statusAfterClear.runtime.generation,
        expectedRevision: statusAfterClear.runtime.revision,
      }, callCtx),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('marks token as secret in discordConsoleSpec', () => {
    const tokenField = discordConsoleSpec.fields.find((f) => f.key === 'token');
    expect(tokenField?.secret).toBe(true);
  });
});

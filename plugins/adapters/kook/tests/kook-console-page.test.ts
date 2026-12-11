import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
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

async function renderPageInSingleBundle(pageEntry: string): Promise<string> {
  const esbuildPath = resolveFirst('esbuild');
  const esbuild = require(esbuildPath) as typeof import('esbuild');
  const reactDir = path.dirname(resolveFirst('react/package.json'));
  const reactDomDir = path.dirname(resolveFirst('react-dom/package.json'));

  const built = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { PageChromeProvider } from '@zhin.js/console-ui';
        import Page from ${JSON.stringify(pageEntry)};
        export function renderEmpty(): string {
          return renderToStaticMarkup(
            React.createElement(PageChromeProvider, null, React.createElement(Page)),
          );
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
  const mod: { exports: { renderEmpty?: () => string } } = { exports: {} };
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
  return mod.exports.renderEmpty ? mod.exports.renderEmpty() : '';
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
    expect(combined).toContain('useLocale');
    expect(combined).toContain('/scope/kook/');
    expect(combined).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);

    const uiAudit = checkPluginPageUi(pluginRoot);
    expect(uiAudit.findings).toEqual([]);
    expect(uiAudit.directiveProblems).toEqual([]);
  });

  it('mounts and renders cleanly when status RPC returns empty {}', async () => {
    const html = await renderPageInSingleBundle(path.join(pagesDir, 'index.tsx'));
    expect(html).toContain('KOOK');
    expect(html).toContain('WebSocket');
    expect(html).toContain('Webhook');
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
});

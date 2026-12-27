import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { extractPageMetadata } from '../../../../packages/console/pagemanager/src/client-build/static-metadata.js';
import LarkWorkbenchPage, { meta as larkPageMeta } from '../pages/index/index.js';
import { LARK_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { LarkAccountForm } from '../pages/index/LarkAccountForm.js';
import {
  importLarkEndpoint,
  testLarkEndpointConnection,
  writebackLarkEndpoints,
} from '../pages/index/workbench.js';
import { LarkAdapter } from '../src/adapter.js';
import { larkConsoleSpec } from '../src/console-spec.js';
import { LARK_SDK_LOG_LEVELS } from '../src/sdk-logger.js';
import {
  applyLarkRegionSelection,
  buildLarkWebhookUrl,
  createEmptyLarkForm,
  createLarkEditBaseline,
  defaultLarkApiBase,
  executeConsoleRpc,
  FEISHU_OPEN_API_BASE,
  generateLarkSecret,
  isLocalOrPrivateOrigin,
  LARK_GLOBAL_OPEN_API_BASE,
  LARK_WORKBENCH_DICTIONARY,
  larkChatHref,
  normalizeLarkDrift,
  normalizeLarkEndpointSummaries,
  normalizeLarkStatus,
  validateAndBuildLarkAddPayload,
  validateAndBuildLarkEditPayload,
  type LarkRpcRuntime,
} from '../pages/index/workbench-model.js';

const t = (zh: string, ...values: readonly (string | number)[]) =>
  zh.replace(/\{(\d+)\}/g, (match, index) => String(values[Number(index)] ?? match));

function readPageSource(relPath: string): string {
  return readFileSync(new URL(relPath, import.meta.url), 'utf8');
}

describe('lark custom workbench contract & static gates', () => {
  it('declares mode, isFeishu, webhookPath, apiBaseUrl, and logLevel in larkConsoleSpec', () => {
    const adapter = new LarkAdapter({} as never);
    const specKeys = larkConsoleSpec.fields.map((field) => field.key);
    expect(specKeys).toEqual(
      expect.arrayContaining([
        'appId',
        'appSecret',
        'isFeishu',
        'mode',
        'webhookPath',
        'encryptKey',
        'verificationToken',
        'apiBaseUrl',
        'streaming',
        'streamingIntervalMs',
        'logLevel',
      ]),
    );
    for (const key of ['mode', 'webhookPath', 'apiBaseUrl', 'logLevel', 'streaming', 'streamingIntervalMs']) {
      expect(adapter.configurationUpdateFields).toContain(key);
    }
    const logField = larkConsoleSpec.fields.find((field) => field.key === 'logLevel');
    expect(logField?.options?.map((opt) => opt.value)).toEqual([...LARK_SDK_LOG_LEVELS]);
    const byKey = new Map(larkConsoleSpec.fields.map((field) => [field.key, field]));
    expect(byKey.get('appSecret')?.secret).toBe(true);
    expect(byKey.get('encryptKey')?.secret).toBe(true);
    expect(byKey.get('verificationToken')?.secret).toBe(true);
    expect(byKey.get('appId')?.secret).not.toBe(true);
  });

  it('extracts valid page metadata without section or duplicate title keywords', () => {
    const pageUrl = new URL('../pages/index/index.tsx', import.meta.url);
    const source = readFileSync(pageUrl, 'utf8');
    const meta = extractPageMetadata(source, pageUrl.pathname) as {
      title?: string;
      titleI18n?: { en?: string };
      section?: string;
      keywords?: { 'zh-CN'?: string[]; en?: string[] };
    };
    expect(meta.section).toBeUndefined();
    expect(meta.title).toBe('Lark');
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']).not.toContain(meta.title);
    expect(meta.keywords?.en?.map((item) => item.toLowerCase())).not.toContain(meta.titleI18n?.en?.toLowerCase());
  });

  it('uses console-ui controls and valid Tailwind scale classes across all workbench files without native controls or Math.random', async () => {
    const pageDir = path.resolve(import.meta.dirname, '../pages/index');
    const files = readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    const pkgRequire = createRequire(path.resolve(import.meta.dirname, '../package.json'));
    const tailwindClassesPath = pkgRequire.resolve('@zhin.js/ui/tailwind-classes');
    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };

    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    const sources: string[] = [];
    for (const file of files) {
      const content = readFileSync(path.join(pageDir, file), 'utf8');
      sources.push(content);
      expect(content).not.toMatch(/<(?:button|input|select|textarea|table|dialog|h1)\b/u);
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);
      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        expect(classifyClassList(match[1]), `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }

    const combined = sources.join('\n');
    const workbenchTsx = readPageSource('../pages/index/LarkWorkbench.tsx');
    expect(larkPageMeta.requiredPermissions).toEqual(['lark:read']);
    expect(combined).not.toMatch(/<Button[^>]*variant="destructive"/u);
    expect(workbenchTsx).toMatch(/<ConfirmDialog[\s\S]*?variant="destructive"/u);
    expect(workbenchTsx).toContain('AdapterWorkbenchShell');
    expect(workbenchTsx).toContain('AdapterAccountCard');
    expect(workbenchTsx).toContain('AdapterEmptyGuide');
    expect(workbenchTsx).not.toContain('WorkbenchHero');
    expect(workbenchTsx).not.toContain('PipelineFlow');
    expect(workbenchTsx).not.toContain('MasterDetailWorkbench');
    expect(workbenchTsx).not.toContain('BotRailItem');
    expect(workbenchTsx).toContain('WorkbenchDrawer');
  });

  it('provides English translations for dual-track onboarding & logLevel workbench copy', () => {
    expect(LARK_WORKBENCH_DICTIONARY['长连接模式（推荐）']).toBeTruthy();
    expect(LARK_WORKBENCH_DICTIONARY['Webhook 事件订阅模式']).toBeTruthy();
    expect(LARK_WORKBENCH_DICTIONARY['SDK 日志级别']).toBeTruthy();
  });
});

describe('lark workbench RPC, dual-track helpers, and CAS edit behavior', () => {
  it('reads res.text() before JSON.parse and rejects HTML payloads with invalid_json', async () => {
    const textSpy = vi.fn(async () => JSON.stringify({ success: true, data: { endpoints: [] } }));
    const runtime: LarkRpcRuntime = {
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: textSpy }) as unknown as Response),
      onUnauthorized: vi.fn(() => true),
      createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
    };

    await expect(executeConsoleRpc('endpoint.list', undefined, runtime)).resolves.toEqual({ endpoints: [] });
    expect(textSpy).toHaveBeenCalledTimes(1);

    const badRuntime: LarkRpcRuntime = {
      ...runtime,
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: async () => '<html>gateway</html>' }) as unknown as Response),
    };
    await expect(executeConsoleRpc('endpoint.list', undefined, badRuntime)).rejects.toMatchObject({
      code: 'invalid_json',
    });
  });

  it('dispatches zhin:auth-required on 401 responses when customFetch is used', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const dispatchEvent = vi.fn();
    (globalThis as { window?: unknown }).window = { dispatchEvent };
    try {
      const runtime: LarkRpcRuntime = {
        fetcher: vi.fn(
          async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ success: false, error: 'Auth required' }) }) as unknown as Response,
        ),
        onUnauthorized: () => false,
        createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
      };

      await expect(executeConsoleRpc('plugin.root/lark.status', undefined, runtime, { customFetch: true })).rejects.toMatchObject({
        status: 401,
      });
      expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'zhin:auth-required' }));
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('generates Lark secrets using crypto.getRandomValues without Math.random', () => {
    const mathSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used');
    });
    try {
      const encryptKey = generateLarkSecret(32);
      const token = generateLarkSecret(24);
      expect(encryptKey).toMatch(/^[A-Za-z0-9]{32}$/u);
      expect(token).toMatch(/^[A-Za-z0-9]{24}$/u);
      expect(mathSpy).not.toHaveBeenCalled();
    } finally {
      mathSpy.mockRestore();
    }
  });

  it('defaults new bots to Feishu websocket mode and supports Lark global + Webhook URL preview', () => {
    const wsDefault = createEmptyLarkForm(['lark-1']);
    expect(wsDefault.id).toBe('lark-2');
    expect(wsDefault.mode).toBe('websocket');
    expect(wsDefault.isFeishu).toBe(true);
    expect(wsDefault.apiBaseUrl).toBe(FEISHU_OPEN_API_BASE);
    expect(wsDefault.logLevel).toBe('error');

    expect(defaultLarkApiBase(false)).toBe(LARK_GLOBAL_OPEN_API_BASE);
    expect(buildLarkWebhookUrl('lark/events', 'https://bot.example.com')).toBe('https://bot.example.com/lark/events');
    expect(isLocalOrPrivateOrigin('http://localhost:8068/lark/webhook')).toBe(true);
    expect(isLocalOrPrivateOrigin('https://bot.example.com/lark/webhook')).toBe(false);
    expect(larkChatHref('lark/main')).toBe('/scope/lark/lark%2Fmain');
  });

  it('validates add payloads (including logLevel & commandPrefix) and preserves mutable vs identity edit semantics', () => {
    const form = {
      ...createEmptyLarkForm([], 'websocket', false),
      appId: 'cli_test123',
      appSecret: 'sec_test123',
      logLevel: 'debug' as const,
      commandPrefix: '/',
    };
    const addResult = validateAndBuildLarkAddPayload(form, t);
    expect(addResult).toEqual({
      ok: true,
      payload: {
        action: 'add',
        id: 'lark-1',
        values: {
          appId: 'cli_test123',
          appSecret: 'sec_test123',
          isFeishu: 'false',
          mode: 'websocket',
          webhookPath: '/lark/webhook',
          apiBaseUrl: LARK_GLOBAL_OPEN_API_BASE,
          streaming: 'true',
          streamingIntervalMs: '1000',
          logLevel: 'debug',
          commandPrefix: '/',
        },
      },
    });

    const baseline = createLarkEditBaseline(
      {
        instanceId: 'lark-inst-1',
        canonicalId: 'lark:lark-1',
        endpointId: 'lark-1',
        revision: 2,
        desiredEnabled: true,
        epoch: 1,
        started: true,
        admitted: true,
      },
      {
        id: 'lark-1',
        instanceId: 'lark-inst-1',
        values: {
          appId: '••••••',
          appSecret: '••••••',
          isFeishu: 'true',
          mode: 'websocket',
          webhookPath: '/lark/webhook',
          apiBaseUrl: FEISHU_OPEN_API_BASE,
          streaming: 'true',
          streamingIntervalMs: '1000',
          logLevel: 'warn',
          commandPrefix: '/',
        },
      },
    );

    expect(baseline.original.logLevel).toBe('warn');
    expect(baseline.original.mode).toBe('websocket');
    expect(baseline.original.commandPrefix).toBe('/');

    // In-place update when changing mode, logLevel, or commandPrefix
    const updateRes = validateAndBuildLarkEditPayload(
      { ...baseline.original, mode: 'webhook', logLevel: 'info', commandPrefix: '' },
      baseline,
      t,
    );
    expect(updateRes).toEqual({
      ok: true,
      payload: {
        action: 'update',
        instanceId: 'lark-inst-1',
        values: {
          mode: 'webhook',
          logLevel: 'info',
          commandPrefix: '',
        },
      },
    });

    // Changing region (isFeishu) triggers replace and allows leaving masked App ID / App Secret blank so backend reuses saved secrets
    const replaceReuseRes = validateAndBuildLarkEditPayload(
      { ...baseline.original, isFeishu: false },
      baseline,
      t,
    );
    expect(replaceReuseRes).toEqual({
      ok: true,
      payload: {
        action: 'replace',
        instanceId: 'lark-inst-1',
        id: 'lark-1',
        values: {
          isFeishu: 'false',
          mode: 'websocket',
          webhookPath: '/lark/webhook',
          apiBaseUrl: FEISHU_OPEN_API_BASE,
          streaming: 'true',
          streamingIntervalMs: '1000',
          logLevel: 'warn',
          commandPrefix: '/',
        },
      },
    });

    // When App ID is unmasked and cleared on replace, it is still rejected
    const replaceMissingAppIdRes = validateAndBuildLarkEditPayload(
      { ...baseline.original, appId: '', isFeishu: false },
      { ...baseline, hasMaskedAppId: false },
      t,
    );
    expect(replaceMissingAppIdRes.ok).toBe(false);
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
      if (chunk.length >= 16) counts.set(chunk, (counts.get(chunk) ?? 0) + 1);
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

describe('lark workbench SSR, region switcher, drift normalizers, and endpointKey RPC contract', () => {
  const pkgRequire = createRequire(import.meta.url);
  const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'));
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
          React.createElement(LarkWorkbenchPage, { ...props, localeOverride: locale }),
        ),
      ),
    );
  }

  it('does not report an account added in the Console as config drift', () => {
    const banner = '检测到配置文件与数据库存在漂移';
    const consoleOnly = { id: 'web-added', kind: 'snapshot_only', origin: 'console' };
    const render = (entries: readonly unknown[]) => renderWorkbench({
      pluginId: 'lark',
      initialStatus: {
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [{ id: 'web-added', instanceId: 'inst-1', values: { appId: 'cli_a1', mode: 'websocket' } }],
        runtime: {
          adapterId: 'lark',
          generation: 1,
          revision: 1,
          needsMigration: false,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [{ endpointId: 'web-added', canonicalId: 'web-added', instanceId: 'inst-1', started: true, desiredEnabled: true, admitted: true }],
        },
      },
      initialDrift: { authority: 'snapshot', entries, canImport: true, canWriteback: true },
    });

    expect(normalizeLarkDrift({ authority: 'snapshot', entries: [consoleOnly] }).hasDivergence).toBe(false);
    expect(render([consoleOnly])).not.toContain(banner);
    // Removed from the file, or a real difference next to it: still reported.
    expect(render([{ id: 'web-added', kind: 'snapshot_only' }])).toContain(banner);
    expect(render([consoleOnly, { id: 'yaml-only', kind: 'config_only' }])).toContain(banner);
  });

  it('normalizes empty, null, and populated status, summaries, drift payloads, and region selection', () => {
    const emptyStatus = normalizeLarkStatus({});
    expect(emptyStatus.configured).toEqual([]);
    expect(emptyStatus.runtime).toBeUndefined();
    expect(normalizeLarkStatus(null).configured).toEqual([]);
    expect(normalizeLarkEndpointSummaries(null)).toEqual([]);
    expect(normalizeLarkEndpointSummaries({})).toEqual([]);

    const emptyDrift = normalizeLarkDrift(null);
    expect(emptyDrift.authority).toBe('config');
    expect(emptyDrift.entries).toEqual([]);

    const drift = normalizeLarkDrift({
      authority: 'snapshot',
      entries: [
        { id: 'lk-cn', kind: 'changed', fields: [{ path: 'logLevel' }, 'streaming'] },
        { id: 'lk-cfg', kind: 'config_only' },
      ],
      unverified: [{ id: 'lk-legacy' }],
      canImport: true,
      canWriteback: true,
    });
    expect(drift.authority).toBe('snapshot');
    expect(drift.entries).toHaveLength(2);
    expect(drift.entries[0]?.fields).toEqual(['logLevel', 'streaming']);
    expect(drift.unverifiedIds).toEqual(['lk-legacy']);
    expect(drift.hasDivergence).toBe(true);

    const cnForm = createEmptyLarkForm([], 'websocket', true);
    const switchedGlobal = applyLarkRegionSelection(cnForm, false);
    expect(switchedGlobal.isFeishu).toBe(false);
    expect(switchedGlobal.apiBaseUrl).toBe(LARK_GLOBAL_OPEN_API_BASE);
    const customProxyForm = { ...cnForm, apiBaseUrl: 'https://proxy.corp.local/open-apis' };
    expect(applyLarkRegionSelection(customProxyForm, false).apiBaseUrl).toBe('https://proxy.corp.local/open-apis');
  });

  it('sends endpointKey in endpoint.test RPC and invokes endpoint-import / endpoint-writeback', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ success: true, data: { ok: true, latencyMs: 11 } }),
      } as unknown as Response;
    });

    await testLarkEndpointConnection('lark', 'lk-cn', fetcher);
    await importLarkEndpoint('lark', { id: 'lk-cfg', start: true, expectedRevision: 4 }, fetcher);
    await writebackLarkEndpoints('lark', { ids: ['lk-cn'], expectedGeneration: 2 }, fetcher);

    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ type: 'endpoint.test', adapter: 'lark', endpointKey: 'lk-cn' });
    expect(calls[1]).toMatchObject({
      type: 'plugin.lark.endpoint-import',
      data: { id: 'lk-cfg', start: true, expectedRevision: 4 },
    });
    expect(calls[2]).toMatchObject({
      type: 'plugin.lark.endpoint-writeback',
      data: { ids: ['lk-cn'], expectedGeneration: 2 },
    });
  });

  it('renders LarkAccountForm cleanly with Alert error, CSPRNG actions, and zero nested buttons', () => {
    const html = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(LarkAccountForm, {
          mode: 'add',
          values: createEmptyLarkForm([], 'webhook', true),
          autoStart: true,
          locale: 'zh-CN',
          msg: LARK_WORKBENCH_MESSAGES['zh-CN'],
          submitting: false,
          error: 'AppID missing',
          onChange: () => undefined,
          onAutoStartChange: () => undefined,
          onValidationError: () => undefined,
          onSubmit: async () => undefined,
          onCancel: () => undefined,
        }),
      ),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('AppID missing');
    const audit = extractTextAndButtonAudit(html);
    expect(audit.nestedButtons).toBe(false);
    expect(audit.unbalancedButtons).toBe(false);
  });

  it('renders cleanly on empty {} / null initial props in zh-CN and en without duplicate text or nested buttons', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      const emptyHtml = renderWorkbench({ initialStatus: {}, initialEndpoints: {}, initialDrift: {} }, locale);
      const nullHtml = renderWorkbench({ initialStatus: null, initialEndpoints: null, initialDrift: null }, locale);
      expect(emptyHtml).toContain('data-slot="adapter-workbench-shell"');
      expect(emptyHtml).toContain('data-slot="adapter-empty-guide"');
      expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
      expect(emptyHtml).not.toContain('data-slot="pipeline-flow"');
      expect(nullHtml).toContain('data-slot="adapter-workbench-shell"');
      expect(nullHtml).toContain('data-slot="adapter-empty-guide"');

      const auditEmpty = extractTextAndButtonAudit(emptyHtml);
      expect(auditEmpty.nestedButtons).toBe(false);
      expect(auditEmpty.unbalancedButtons).toBe(false);
      expect(auditEmpty.duplicateChunks, `${locale} empty duplicate text`).toEqual([]);

      const auditNull = extractTextAndButtonAudit(nullHtml);
      expect(auditNull.nestedButtons).toBe(false);
      expect(auditNull.unbalancedButtons).toBe(false);
      expect(auditNull.duplicateChunks, `${locale} null duplicate text`).toEqual([]);
    }
  });

  it('renders populated Feishu WS & Lark Global Webhook accounts across Tab 1 and Tab 2 in zh-CN and en cleanly', () => {
    const populatedProps = {
      pluginId: 'lark',
      initialStatus: {
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [
          {
            id: 'feishu-ws',
            instanceId: 'lark:feishu-ws',
            values: {
              isFeishu: 'true',
              mode: 'websocket',
              appId: 'cli_a100001',
              appSecret: '••••••',
              streaming: 'true',
              streamingIntervalMs: '800',
              logLevel: 'info',
            },
          },
          {
            id: 'lark-hook',
            instanceId: 'lark:lark-hook',
            values: {
              isFeishu: 'false',
              mode: 'webhook',
              appId: 'cli_b200002',
              appSecret: '••••••',
              encryptKey: '••••••',
              verificationToken: '••••••',
              webhookPath: '/lark/global-hook',
              streaming: 'false',
              logLevel: 'warn',
            },
          },
        ],
        runtime: {
          adapterId: 'lark',
          generation: 4,
          revision: 3,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            {
              endpointId: 'feishu-ws',
              canonicalId: 'feishu-ws',
              instanceId: 'lark:feishu-ws',
              started: true,
              desiredEnabled: true,
              admitted: true,
            },
            {
              endpointId: 'lark-hook',
              canonicalId: 'lark-hook',
              instanceId: 'lark:lark-hook',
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
            endpoint: { adapter: 'lark', id: 'feishu-ws' },
            name: 'feishu-ws',
            status: 'online',
            connected: true,
            phase: 'online',
            messageStats: { sent: 15, received: 22 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        entries: [
          { id: 'feishu-ws', kind: 'changed', fields: [{ path: 'logLevel' }] },
          { id: 'lark-cfg', kind: 'config_only' },
        ],
        unverified: [{ id: 'lark-legacy' }],
        canImport: true,
        canWriteback: true,
      },
      initialTestFeedback: {
        'lark:feishu-ws': {
          accountKey: 'lark:feishu-ws',
          instanceId: 'lark:feishu-ws',
          endpointKey: 'feishu-ws',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 24,
          phase: 'online',
          transportState: 'ws-ready',
          message: 'Tenant token fetched OK',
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
      expect(runtimeHtml).toContain('feishu-ws');
      expect(runtimeHtml).toContain('/scope/lark/');
      expect(runtimeHtml).toContain('24 ms');
      expect(runtimeHtml).toContain('Tenant token fetched OK');
      expect(runtimeHtml).toContain(locale === 'en' ? 'Feishu / Lark' : '飞书 / Lark');
      const runtimeAudit = extractTextAndButtonAudit(runtimeHtml);
      expect(runtimeAudit.nestedButtons).toBe(false);
      expect(runtimeAudit.unbalancedButtons).toBe(false);
      expect(runtimeAudit.duplicateChunks, `${locale} runtime duplicate text`).toEqual([]);

      const guideHtml = renderWorkbench({ ...populatedProps, initialTab: 'guide' }, locale);
      expect(guideHtml).toContain('https://open.feishu.cn/app');
      expect(guideHtml).toContain('lark-cfg');
      const guideAudit = extractTextAndButtonAudit(guideHtml);
      expect(guideAudit.nestedButtons).toBe(false);
      expect(guideAudit.unbalancedButtons).toBe(false);
      expect(guideAudit.duplicateChunks, `${locale} guide duplicate text`).toEqual([]);
    }
  });
});

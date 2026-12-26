import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { extractPageMetadata } from '../../../../packages/console/pagemanager/src/client-build/static-metadata.js';
import WecomWorkbenchPage, { meta as wecomPageMeta } from '../pages/index/index.js';
import { WECOM_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { WecomAccountForm } from '../pages/index/WecomAccountForm.js';
import {
  importWecomEndpoint,
  testWecomEndpointConnection,
  writebackWecomEndpoints,
} from '../pages/index/workbench.js';
import {
  buildWecomCallbackUrl,
  createEmptyWecomForm,
  createWecomEditBaseline,
  DEFAULT_WECOM_API_BASE_URL,
  DEFAULT_WECOM_WEBHOOK_PATH,
  executeConsoleRpc,
  generateWecomEncodingAESKey,
  generateWecomToken,
  isLocalOrPrivateOrigin,
  isValidWecomEncodingAESKey,
  normalizeWecomDrift,
  normalizeWecomEndpointSummaries,
  normalizeWecomStatus,
  validateAndBuildWecomAddPayload,
  validateAndBuildWecomEditPayload,
  WECOM_WORKBENCH_DICTIONARY,
  wecomChatHref,
  type WecomRpcRuntime,
} from '../pages/index/workbench-model.js';

import { WecomAdapter } from '../src/adapter.js';
import { wecomConsoleSpec } from '../src/console-spec.js';
import { getAesKey } from '../src/protocol.js';

const t = (zh: string, ...values: readonly (string | number)[]) =>
  zh.replace(/\{(\d+)\}/g, (match, index) => String(values[Number(index)] ?? match));

function readPageSource(relPath: string): string {
  return readFileSync(new URL(relPath, import.meta.url), 'utf8');
}

describe('wecom custom workbench contract & static gates', () => {
  it('declares webhookPath and apiBaseUrl in wecomConsoleSpec aligned with WecomAdapter', () => {
    const adapter = new WecomAdapter({} as never);
    const specKeys = wecomConsoleSpec.fields.map((field) => field.key);
    for (const key of adapter.configurationUpdateFields) {
      expect(specKeys).toContain(key);
    }
    expect(specKeys).toEqual(
      expect.arrayContaining(['corpId', 'agentId', 'agentSecret', 'token', 'encodingAESKey', 'webhookPath', 'apiBaseUrl']),
    );
    const byKey = new Map(wecomConsoleSpec.fields.map((field) => [field.key, field]));
    expect(byKey.get('corpId')?.secret).not.toBe(true);
    expect(byKey.get('agentSecret')?.secret).toBe(true);
    expect(byKey.get('token')?.secret).toBe(true);
    expect(byKey.get('encodingAESKey')?.secret).toBe(true);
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
    expect(meta.title).toBe('企业微信');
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
    const workbenchTsx = readPageSource('../pages/index/WecomWorkbench.tsx');
    expect(wecomPageMeta.requiredPermissions).toEqual(['wecom:read']);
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

  it('provides English translations for primary workbench strings', () => {
    expect(WECOM_WORKBENCH_DICTIONARY['新增企业微信应用']).toBeTruthy();
    expect(WECOM_WORKBENCH_DICTIONARY['复制回调 URL']).toBeTruthy();
  });
});

describe('wecom workbench RPC & crypto helpers', () => {
  it('parses response via text() + JSON.parse and catches invalid JSON cleanly', async () => {
    const textSpy = vi.fn(async () => JSON.stringify({ success: true, data: { ok: true } }));
    const runtime: WecomRpcRuntime = {
      fetcher: vi.fn(async () => ({ ok: true, status: 200, text: textSpy }) as unknown as Response),
      onUnauthorized: vi.fn(() => true),
      createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
    };

    await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, runtime)).resolves.toEqual({ ok: true });
    expect(textSpy).toHaveBeenCalledTimes(1);

    const badRuntime: WecomRpcRuntime = {
      ...runtime,
      fetcher: vi.fn(async () => ({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' }) as unknown as Response),
    };
    await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, badRuntime)).rejects.toMatchObject({
      code: 'invalid_json',
      status: 502,
    });
  });

  it('triggers unauthorized handler and dispatches zhin:auth-required on 401 responses', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const dispatchEvent = vi.fn();
    (globalThis as { window?: unknown }).window = { dispatchEvent };
    try {
      const onUnauthorized = vi.fn(() => false);
      const runtime: WecomRpcRuntime = {
        fetcher: vi.fn(
          async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ success: false, error: 'Unauthorized', code: 'unauthorized' }) }) as unknown as Response,
        ),
        onUnauthorized,
        createError: (message, code, status) => Object.assign(new Error(message), { code, status }),
      };

      await expect(executeConsoleRpc('plugin.root/wecom.status', undefined, runtime, { customFetch: true })).rejects.toMatchObject({
        status: 401,
      });
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
      expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'zhin:auth-required' }));
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('generates valid WeCom Token and 43-char EncodingAESKey via crypto.getRandomValues without Math.random', () => {
    const mathSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used');
    });
    try {
      const token = generateWecomToken(24);
      expect(token).toMatch(/^[A-Za-z0-9]{24}$/u);

      const aesKey = generateWecomEncodingAESKey();
      expect(aesKey).toMatch(/^[A-Za-z0-9]{43}$/u);
      expect(isValidWecomEncodingAESKey(aesKey)).toBe(true);
      expect(getAesKey(aesKey)).toHaveLength(32);
      expect(mathSpy).not.toHaveBeenCalled();
    } finally {
      mathSpy.mockRestore();
    }
  });

  it('builds Webhook callback URL preview and classifies private vs public origins', () => {
    expect(buildWecomCallbackUrl('wecom/custom', 'https://bot.example.com/')).toBe('https://bot.example.com/wecom/custom');
    expect(buildWecomCallbackUrl(undefined, 'bot.example.com')).toBe(`https://bot.example.com${DEFAULT_WECOM_WEBHOOK_PATH}`);
    expect(isLocalOrPrivateOrigin('http://127.0.0.1:8086/wecom/callback')).toBe(true);
    expect(isLocalOrPrivateOrigin('https://bot.example.com/wecom/callback')).toBe(false);
    expect(wecomChatHref('corp/1')).toBe('/scope/wecom/corp%2F1');
  });

  it('validates add payloads and prefills edit form with non-secret fields only', () => {
    const addForm = {
      ...createEmptyWecomForm(['wecom-1']),
      corpId: 'ww123',
      agentId: '1000002',
      agentSecret: 'sec-1',
      token: 'tok-1',
      encodingAESKey: generateWecomEncodingAESKey(),
      webhookPath: 'wecom/hook',
      commandPrefix: '#',
    };
    expect(addForm.id).toBe('wecom-2');
    const addResult = validateAndBuildWecomAddPayload(addForm, t);
    expect(addResult).toEqual({
      ok: true,
      payload: {
        action: 'add',
        id: 'wecom-2',
        values: {
          corpId: 'ww123',
          agentId: '1000002',
          agentSecret: 'sec-1',
          token: 'tok-1',
          encodingAESKey: addForm.encodingAESKey,
          webhookPath: '/wecom/hook',
          apiBaseUrl: DEFAULT_WECOM_API_BASE_URL,
          commandPrefix: '#',
        },
      },
    });

    const baseline = createWecomEditBaseline(
      {
        instanceId: 'wecom-inst-1',
        canonicalId: 'wecom:wecom-2',
        endpointId: 'wecom-2',
        revision: 1,
        desiredEnabled: true,
        epoch: 1,
        started: true,
        admitted: true,
      },
      {
        id: 'wecom-2',
        instanceId: 'wecom-inst-1',
        values: {
          corpId: 'ww123',
          agentId: '1000002',
          agentSecret: '••••••',
          token: '••••••',
          encodingAESKey: '••••••',
          webhookPath: '/wecom/hook',
          apiBaseUrl: 'https://proxy.example.com',
          commandPrefix: '#',
        },
      },
    );

    expect(baseline.original.corpId).toBe('ww123');
    expect(baseline.hasMaskedCorpId).toBe(false);
    expect(baseline.original.agentId).toBe('1000002');
    expect(baseline.original.webhookPath).toBe('/wecom/hook');
    expect(baseline.original.apiBaseUrl).toBe('https://proxy.example.com');
    expect(baseline.original.commandPrefix).toBe('#');

    // Mutable update (clear prefix & change webhookPath) does not trigger replace or require secrets
    const updateRes = validateAndBuildWecomEditPayload(
      { ...baseline.original, webhookPath: '/wecom/v2', commandPrefix: '' },
      baseline,
      t,
    );
    expect(updateRes).toEqual({
      ok: true,
      payload: {
        action: 'update',
        instanceId: 'wecom-inst-1',
        values: { webhookPath: '/wecom/v2', commandPrefix: '' },
      },
    });

    // Changing identity (agentId) triggers replace and allows leaving existing saved secrets blank
    const replaceReuseRes = validateAndBuildWecomEditPayload(
      { ...baseline.original, agentId: '1000009' },
      baseline,
      t,
    );
    expect(replaceReuseRes).toEqual({
      ok: true,
      payload: {
        action: 'replace',
        instanceId: 'wecom-inst-1',
        id: 'wecom-2',
        values: {
          corpId: 'ww123',
          agentId: '1000009',
          webhookPath: '/wecom/hook',
          apiBaseUrl: 'https://proxy.example.com',
          commandPrefix: '#',
        },
      },
    });

    // Clearing non-secret corpId on replace is still rejected
    const replaceMissingCorpRes = validateAndBuildWecomEditPayload(
      { ...baseline.original, corpId: '', agentId: '1000009' },
      baseline,
      t,
    );
    expect(replaceMissingCorpRes.ok).toBe(false);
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

describe('wecom workbench SSR, drift normalizers, and endpointKey RPC contract', () => {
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
          React.createElement(WecomWorkbenchPage, { ...props, localeOverride: locale }),
        ),
      ),
    );
  }

  it('does not report an account added in the Console as config drift', () => {
    const banner = '检测到配置文件与数据库快照存在漂移';
    const consoleOnly = { id: 'web-added', kind: 'snapshot_only', origin: 'console' };
    const render = (entries: readonly unknown[]) => renderWorkbench({
      pluginId: 'wecom',
      initialStatus: {
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [{ id: 'web-added', instanceId: 'inst-1', values: { corpId: 'ww1', agentId: '1' } }],
        runtime: {
          adapterId: 'wecom',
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

    expect(normalizeWecomDrift({ authority: 'snapshot', entries: [consoleOnly] }).hasDivergence).toBe(false);
    expect(render([consoleOnly])).not.toContain(banner);
    // Removed from the file, or a real difference next to it: still reported.
    expect(render([{ id: 'web-added', kind: 'snapshot_only' }])).toContain(banner);
    expect(render([consoleOnly, { id: 'yaml-only', kind: 'config_only' }])).toContain(banner);
  });

  it('normalizes empty, null, and populated status, summaries, and drift payloads safely', () => {
    const emptyStatus = normalizeWecomStatus({});
    expect(emptyStatus.configured).toEqual([]);
    expect(emptyStatus.runtime).toBeUndefined();
    expect(normalizeWecomStatus(null).configured).toEqual([]);
    expect(normalizeWecomEndpointSummaries(null)).toEqual([]);
    expect(normalizeWecomEndpointSummaries({})).toEqual([]);

    const emptyDrift = normalizeWecomDrift(null);
    expect(emptyDrift.authority).toBe('config');
    expect(emptyDrift.entries).toEqual([]);

    const drift = normalizeWecomDrift({
      authority: 'snapshot',
      entries: [
        { id: 'wc-corp', kind: 'changed', fields: [{ path: 'token' }, 'encodingAESKey'] },
        { id: 'wc-cfg', kind: 'config_only' },
      ],
      unverified: [{ id: 'wc-legacy' }],
      canImport: true,
      canWriteback: true,
    });
    expect(drift.authority).toBe('snapshot');
    expect(drift.entries).toHaveLength(2);
    expect(drift.entries[0]?.fields).toEqual(['token', 'encodingAESKey']);
    expect(drift.unverifiedIds).toEqual(['wc-legacy']);
    expect(drift.hasDivergence).toBe(true);
  });

  it('sends endpointKey in endpoint.test RPC and invokes endpoint-import / endpoint-writeback', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ success: true, data: { ok: true, latencyMs: 14 } }),
      } as unknown as Response;
    });

    await testWecomEndpointConnection('wecom', 'wc-corp', fetcher);
    await importWecomEndpoint('wecom', { id: 'wc-cfg', start: true, expectedRevision: 2 }, fetcher);
    await writebackWecomEndpoints('wecom', { ids: ['wc-corp'], expectedGeneration: 1 }, fetcher);

    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ type: 'endpoint.test', adapter: 'wecom', endpointKey: 'wc-corp' });
    expect(calls[1]).toMatchObject({
      type: 'plugin.wecom.endpoint-import',
      data: { id: 'wc-cfg', start: true, expectedRevision: 2 },
    });
    expect(calls[2]).toMatchObject({
      type: 'plugin.wecom.endpoint-writeback',
      data: { ids: ['wc-corp'], expectedGeneration: 1 },
    });
  });

  it('renders WecomAccountForm cleanly with Alert error and zero nested buttons', () => {
    const html = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(WecomAccountForm, {
          mode: 'add',
          values: createEmptyWecomForm([]),
          autoStart: true,
          locale: 'zh-CN',
          msg: WECOM_WORKBENCH_MESSAGES['zh-CN'],
          submitting: false,
          error: 'CorpID invalid',
          onChange: () => undefined,
          onAutoStartChange: () => undefined,
          onValidationError: () => undefined,
          onSubmit: async () => undefined,
          onCancel: () => undefined,
        }),
      ),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('CorpID invalid');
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

  it('renders populated WeCom accounts across Tab 1 and Tab 2 in zh-CN and en cleanly', () => {
    const populatedProps = {
      pluginId: 'wecom',
      initialStatus: {
        canAdd: true,
        canRemove: true,
        configStore: true,
        configured: [
          {
            id: 'wc-corp',
            instanceId: 'wecom:wc-corp',
            values: {
              corpId: 'ww1122334455',
              agentId: '1000002',
              agentSecret: '••••••',
              token: '••••••',
              encodingAESKey: '••••••',
              webhookPath: '/wecom/corp',
              apiBaseUrl: 'https://qyapi.weixin.qq.com',
            },
          },
          {
            id: 'wc-backup',
            instanceId: 'wecom:wc-backup',
            values: {
              corpId: 'ww9988776655',
              agentId: '1000009',
              agentSecret: '',
              token: '',
              encodingAESKey: '',
              webhookPath: '/wecom/backup',
            },
          },
        ],
        runtime: {
          adapterId: 'wecom',
          generation: 3,
          revision: 2,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          endpoints: [
            {
              endpointId: 'wc-corp',
              canonicalId: 'wc-corp',
              instanceId: 'wecom:wc-corp',
              started: true,
              desiredEnabled: true,
              admitted: true,
            },
            {
              endpointId: 'wc-backup',
              canonicalId: 'wc-backup',
              instanceId: 'wecom:wc-backup',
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
            endpoint: { adapter: 'wecom', id: 'wc-corp' },
            name: 'wc-corp',
            status: 'online',
            connected: true,
            phase: 'online',
            messageStats: { sent: 9, received: 14 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        entries: [
          { id: 'wc-corp', kind: 'changed', fields: [{ path: 'webhookPath' }] },
          { id: 'wc-cfg', kind: 'config_only' },
        ],
        unverified: [{ id: 'wc-legacy' }],
        canImport: true,
        canWriteback: true,
      },
      initialTestFeedback: {
        'wecom:wc-corp': {
          accountKey: 'wecom:wc-corp',
          instanceId: 'wecom:wc-corp',
          endpointKey: 'wc-corp',
          ok: true,
          reachable: true,
          connected: true,
          latencyMs: 19,
          phase: 'online',
          transportState: 'callback-ready',
          message: 'AccessToken fetched OK',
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
      expect(runtimeHtml).toContain('wc-corp');
      expect(runtimeHtml).toContain('/scope/wecom/');
      expect(runtimeHtml).toContain('19 ms');
      expect(runtimeHtml).toContain('AccessToken fetched OK');
      expect(runtimeHtml).toContain(locale === 'en' ? 'WeCom' : '企业微信');
      const runtimeAudit = extractTextAndButtonAudit(runtimeHtml);
      expect(runtimeAudit.nestedButtons).toBe(false);
      expect(runtimeAudit.unbalancedButtons).toBe(false);
      expect(runtimeAudit.duplicateChunks, `${locale} runtime duplicate text`).toEqual([]);

      const guideHtml = renderWorkbench({ ...populatedProps, initialTab: 'guide' }, locale);
      expect(guideHtml).toContain('https://work.weixin.qq.com/wework_admin/frame');
      expect(guideHtml).toContain('wc-cfg');
      const guideAudit = extractTextAndButtonAudit(guideHtml);
      expect(guideAudit.nestedButtons).toBe(false);
      expect(guideAudit.unbalancedButtons).toBe(false);
      expect(guideAudit.duplicateChunks, `${locale} guide duplicate text`).toEqual([]);
    }
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { satoriConsoleSpec } from '../src/console-spec.js';
import { createSatoriConsoleRpc } from '../src/console.js';
import SatoriConsolePage, { SatoriWorkbench, meta } from '../pages/index/index.js';
import { SATORI_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { SatoriAccountForm } from '../pages/index/SatoriAccountForm.js';
import {
  buildSatoriAccountRows,
  buildSatoriApiPreview,
  buildSatoriScopeUrl,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  callConsoleRpc,
  createEmptySatoriForm,
  generateSatoriToken,
  mutateSatoriAccount,
  normalizeSatoriDrift,
  normalizeSatoriEndpoints,
  normalizeSatoriStatus,
  testSatoriEndpoint,
  validateAndBuildSatoriPayload,
  writebackSatoriConfig,
} from '../pages/index/rpc.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/satori/tests');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(testsDir, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'));
const { renderToStaticMarkup, renderToString } = consoleUiRequire('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/ui/tailwind-classes');

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    createElement(
      ConsoleUiI18nProvider,
      { locale },
      createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        createElement(SatoriConsolePage, { initialLocale: locale, ...props }),
      ),
    ),
  );
}

function renderStaticWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToStaticMarkup(
    createElement(
      ConsoleUiI18nProvider,
      { locale },
      createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        createElement(SatoriWorkbench, { initialLocale: locale, ...props }),
      ),
    ),
  );
}

function collectDuplicateLongTextNodes(html: string): string[] {
  const withoutCode = html
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/giu, ' ')
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/giu, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/giu, ' ');
  const textChunks = withoutCode
    .replace(/<[^>]+>/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/gu, ' ').trim().toLowerCase())
    .filter((line) => line.length >= 16);

  const counts = new Map<string, number>();
  for (const chunk of textChunks) {
    counts.set(chunk, (counts.get(chunk) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([chunk, count]) => `${count}x "${chunk}"`);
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Satori Console Workbench', () => {
  it('satisfies page meta permission & keyword contracts without section', () => {
    expect(meta.title).toBe('Satori');
    expect(meta.titleI18n?.en).toBe('Satori');
    expect(meta.requiredPermissions).toEqual(['satori:read']);
    expect((meta as { section?: string }).section).toBeUndefined();

    const keywordsMap = meta.keywords as Readonly<Record<string, readonly string[]>>;
    expect(keywordsMap['zh-CN']?.length).toBeGreaterThan(0);
    expect(keywordsMap.en?.length).toBeGreaterThan(0);
    for (const locale of ['zh-CN', 'en'] as const) {
      const list = keywordsMap[locale] ?? [];
      expect(list.some((item) => item.toLowerCase().includes('satori'))).toBe(false);
    }
  });

  it('uses only Console-scale Tailwind classes, no native form controls, and zero unsafe browser patterns', async () => {
    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };
    const pageDir = path.resolve(testsDir, '../pages/index');
    const files = fs.readdirSync(pageDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(6);

    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pageDir, file), 'utf8');
      expect(content).not.toMatch(/Math\.random/u);
      expect(content).not.toMatch(/node:/u);
      expect(content).not.toMatch(/\b(?:WorkbenchHero|PipelineFlow|MasterDetailWorkbench|BotRailItem)\b/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        const findings = classifyClassList(match[1]);
        expect(findings, `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }
  });

  it('preserves console-spec fields, includes connection/heartbeat_interval, and merges commandPrefix in RPC status', async () => {
    const keys = satoriConsoleSpec.fields.map((field) => field.key);
    expect(keys).toEqual(
      expect.arrayContaining(['platform', 'userId', 'connection', 'baseUrl', 'path', 'heartbeat_interval', 'token']),
    );

    const rpc = createSatoriConsoleRpc(
      { has: () => false, use: () => { throw new Error('unused'); } },
      () => ({ connection: 'webhook', heartbeat_interval: 15000, commandPrefix: '#', token: 'secret-should-not-leak' }),
    );
    for (const methodName of [
      'status',
      'endpoint-drift',
      'endpoint-add',
      'endpoint-update',
      'endpoint-start',
      'endpoint-stop',
      'endpoint-remove',
      'endpoint-replace',
      'endpoint-import',
      'endpoint-writeback',
    ]) {
      expect(rpc.methods.has(methodName)).toBe(true);
    }
    const status = await rpc.methods.get('status')!.handler({}, {
      method: 'status',
      principal: { id: 'owner', roles: ['owner'], permissions: ['satori:read'] },
      signal: new AbortController().signal,
    } as never) as {
      fields?: readonly { key: string }[];
      extra?: Record<string, unknown>;
    };

    expect(status.fields?.some((field) => field.key === 'commandPrefix')).toBe(true);
    expect(status.extra).toEqual({
      protocol: 'Satori v1',
      connection: 'webhook',
      heartbeat_interval: 15000,
      defaultCommandPrefix: '#',
    });
    expect(JSON.stringify(status.extra)).not.toContain('secret-should-not-leak');
  });

  it('defensively normalizes empty {}, null, and malformed inputs without throwing', () => {
    for (const input of [{}, null, undefined, 'bad', 42]) {
      expect(normalizeSatoriStatus(input)).toEqual({});
      expect(normalizeSatoriEndpoints(input)).toEqual([]);
      expect(normalizeSatoriDrift(input)).toEqual({});
      expect(buildSatoriAccountRows(input as never, input as never, input as never)).toEqual([]);
    }
  });

  it('generates tokens using crypto.getRandomValues and validates identity-replace + empty commandPrefix', () => {
    const getRandomSpy = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const token = generateSatoriToken(16);
    expect(getRandomSpy).toHaveBeenCalledTimes(1);
    expect(token).toMatch(/^[0-9a-f]{32}$/u);
    getRandomSpy.mockRestore();

    expect(buildSatoriApiPreview('http://127.0.0.1:5140/')).toBe('http://127.0.0.1:5140/v1/{resource}.{method}');
    expect(buildSatoriWsPreview('https://satori.example.com/v1')).toBe('wss://satori.example.com/v1');
    expect(buildSatoriWebhookPreview('satori/hook', 'https://bot.example.com')).toBe('https://bot.example.com/satori/hook');
    expect(buildSatoriScopeUrl('satori main')).toBe('/scope/satori/satori%20main');

    const emptyPrefixAdd = validateAndBuildSatoriPayload(
      {
        mode: 'add',
        id: 'bot-a',
        platform: 'chronocat',
        userId: '10001',
        connection: 'ws',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        heartbeatInterval: '10000',
        token: 'real-secret',
        commandPrefix: '',
      },
      'zh-CN',
    );
    expect(emptyPrefixAdd.ok).toBe(true);
    if (emptyPrefixAdd.ok) {
      expect(emptyPrefixAdd.replacing).toBe(false);
      expect(emptyPrefixAdd.values.commandPrefix).toBe('');
      expect(emptyPrefixAdd.values.platform).toBe('chronocat');
      expect(emptyPrefixAdd.values.userId).toBe('10001');
    }

    const maskedReplace = validateAndBuildSatoriPayload(
      {
        mode: 'edit',
        instanceId: 'inst-1',
        originalId: 'bot-a',
        originalPlatform: 'chronocat',
        originalUserId: '10001',
        id: 'bot-a',
        platform: 'onebot',
        userId: '10001',
        connection: 'webhook',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        heartbeatInterval: '',
        token: '••••••',
        commandPrefix: '!',
      },
      'en',
    );
    expect(maskedReplace.ok).toBe(false);
  });

  it('parses RPC responses safely and sends canonical Console envelopes for endpoint.test and plugin actions', async () => {
    const calls: Array<{ type: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ type: String(body.type ?? ''), body });
      return new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true, latencyMs: 11 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const testResult = await testSatoriEndpoint('satori~bot-1');
    expect(testResult.connected).toBe(true);
    expect(calls[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'satori',
      endpointKey: 'satori~bot-1',
    });

    await mutateSatoriAccount('root/satori', 'import', {
      id: 'bot-1',
      start: true,
      expectedGeneration: 2,
      expectedRevision: 5,
      confirmMigration: true,
    });
    expect(calls[1]?.body).toMatchObject({
      type: 'plugin.root/satori.endpoint-import',
      data: { id: 'bot-1', start: true, expectedGeneration: 2, expectedRevision: 5, confirmMigration: true },
    });

    await writebackSatoriConfig('root/satori', ['bot-1'], 2);
    expect(calls[2]?.body).toMatchObject({
      type: 'plugin.root/satori.endpoint-writeback',
      data: { ids: ['bot-1'], expectedGeneration: 2 },
    });

    fetchMock.mockResolvedValueOnce(new Response('not-json', { status: 502 }));
    await expect(callConsoleRpc('plugin.root/satori.status', {})).rejects.toThrow(/not-json/u);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, data: { displayName: 'Satori' } }), { status: 200 }),
    );
    const res = await callConsoleRpc<{ displayName: string }>('plugin.root/satori.status', {});
    expect(res.displayName).toBe('Satori');
  });

  it('mounts safely with empty {} and null payloads using AdapterWorkbenchShell and AdapterEmptyGuide', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      for (const emptyProps of [
        { initialStatus: {}, initialEndpoints: {}, initialDrift: {} },
        { initialStatus: null, initialEndpoints: null, initialDrift: null },
      ]) {
        const ssr = renderWorkbench(emptyProps, locale);
        expect(ssr).toContain('data-slot="adapter-workbench-shell"');
        expect(ssr).toContain('data-slot="adapter-empty-guide"');
        expect(ssr).not.toContain('data-slot="workbench-hero"');
        expect(ssr).not.toContain('data-slot="pipeline-flow"');
        expect(ssr).not.toContain('data-slot="master-detail-workbench"');
        assertNoNestedButtons(ssr);

        const staticHtml = renderStaticWorkbench(emptyProps, locale);
        expect(collectDuplicateLongTextNodes(staticHtml)).toEqual([]);
        assertNoNestedButtons(staticHtml);
      }
    }

    const bareDefaultHtml = renderToString(createElement(SatoriConsolePage));
    expect(bareDefaultHtml).toContain('data-slot="adapter-workbench-shell"');
    assertNoNestedButtons(bareDefaultHtml);
  });

  it('renders a WebSocket account that does not set its own heartbeat interval', () => {
    const html = renderStaticWorkbench({
      initialStatus: {
        adapterKey: 'satori',
        extra: { connection: 'ws', heartbeat_interval: 15000 },
        configured: [{ id: 'bot', instanceId: 'inst-1', values: { platform: 'qq', userId: '1', connection: 'ws' } }],
      },
    }, 'zh-CN');
    expect(html).toContain('15000 ms');
  });

  it('renders populated multi-account AdapterAccountCard grid, switches, probe results, capability matrix, and tab 2 guide without duplicates', () => {
    expect(Object.keys(SATORI_WORKBENCH_MESSAGES.en).sort()).toEqual(
      Object.keys(SATORI_WORKBENCH_MESSAGES['zh-CN']).sort(),
    );

    const status = {
      adapterKey: 'satori',
      displayName: 'Satori',
      canAdd: true,
      canRemove: true,
      extra: {
        protocol: 'Satori v1',
        connection: 'ws',
        heartbeat_interval: 10000,
        defaultCommandPrefix: '#',
      },
      configured: [
        {
          id: 'chronocat-main',
          instanceId: 'inst-1',
          values: {
            platform: 'chronocat',
            userId: '123456',
            connection: 'ws',
            baseUrl: 'http://127.0.0.1:5140',
            heartbeat_interval: '10000',
            token: '••••••',
            commandPrefix: '#',
          },
        },
        {
          id: 'koishi-webhook',
          instanceId: 'inst-2',
          values: {
            platform: 'qq',
            userId: '987654',
            connection: 'webhook',
            baseUrl: 'https://koishi.example.com',
            path: '/satori/webhook',
            token: '${SATORI_HOOK_TOKEN}',
            commandPrefix: '',
          },
        },
      ],
      runtime: {
        generation: 3,
        revision: 7,
        canManage: true,
        canUpdate: true,
        canReplace: true,
        needsMigration: true,
        canMigrate: true,
        endpoints: [
          {
            endpointId: 'chronocat-main',
            instanceId: 'inst-1',
            canonicalId: 'satori~chronocat-main',
            desiredEnabled: true,
            started: true,
            connected: true,
          },
          {
            endpointId: 'koishi-webhook',
            instanceId: 'inst-2',
            canonicalId: 'satori~koishi-webhook',
            desiredEnabled: false,
            started: false,
            connected: false,
            error: 'Webhook handshake timeout',
          },
        ],
      },
    };

    const drift = {
      authority: 'snapshot' as const,
      canImport: true,
      canWriteback: true,
      entries: [
        { id: 'chronocat-main', kind: 'changed' as const, fields: [{ path: 'baseUrl' }] },
        { id: 'legacy-bot', kind: 'config_only' as const },
      ],
    };

    const endpoints = [
      {
        id: 'satori~chronocat-main',
        endpoint: { id: 'satori~chronocat-main', adapter: 'satori' },
        name: 'chronocat-main',
        adapter: 'satori',
        connected: true,
        status: 'online',
        transportState: 'open',
        messageStats: { sent: 12, received: 34 },
      },
    ];

    const rows = buildSatoriAccountRows(status, endpoints, drift);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.chatUrl).toBe('/scope/satori/chronocat-main');
    expect(rows[1]?.chatUrl).toBe('/scope/satori/koishi-webhook');
    expect(rows[1]?.hasCommandPrefixOverride).toBe(true);
    expect(rows[1]?.commandPrefix).toBe('');

    for (const locale of ['zh-CN', 'en'] as const) {
      const htmlFirst = renderStaticWorkbench(
        {
          initialStatus: status,
          initialEndpoints: endpoints,
          initialDrift: drift,
          initialTestFeedback: {
            'inst-1': {
              accountKey: 'inst-1',
              ok: true,
              reachable: true,
              connected: true,
              latencyMs: 14,
              phase: 'online',
              transportState: 'open',
              message: 'Endpoint 已连接',
              testedAt: Date.now(),
            },
          },
        },
        locale,
      );
      expect(htmlFirst).toContain('data-slot="adapter-workbench-shell"');
      expect(htmlFirst.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
      expect(htmlFirst).not.toContain('data-slot="bot-rail-item"');
      expect(htmlFirst).toContain('role="switch"');
      expect(htmlFirst).toContain('/scope/satori/chronocat-main');
      expect(htmlFirst).toContain('14 ms');
      expect(htmlFirst).toContain('6 / 6');
      expect(collectDuplicateLongTextNodes(htmlFirst)).toEqual([]);
      assertNoNestedButtons(htmlFirst);

      const htmlSecond = renderStaticWorkbench(
        {
          initialStatus: status,
          initialEndpoints: endpoints,
          initialDrift: drift,
          initialSelectedKey: 'inst-2',
        },
        locale,
      );
      expect(htmlSecond).toContain('/scope/satori/koishi-webhook');
      expect(htmlSecond).toContain('/satori/webhook');
      expect(collectDuplicateLongTextNodes(htmlSecond)).toEqual([]);
      assertNoNestedButtons(htmlSecond);

      const htmlGuide = renderStaticWorkbench(
        {
          initialStatus: status,
          initialEndpoints: endpoints,
          initialDrift: drift,
          initialStageTab: 'guide',
        },
        locale,
      );
      expect(htmlGuide).toContain('legacy-bot');
      expect(htmlGuide).toContain(SATORI_WORKBENCH_MESSAGES[locale].guideTitle);
      expect(collectDuplicateLongTextNodes(htmlGuide)).toEqual([]);
      assertNoNestedButtons(htmlGuide);
    }

    const formHtml = renderToString(
      createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        createElement(SatoriAccountForm, {
          initialForm: {
            ...createEmptySatoriForm(status),
            mode: 'edit',
            instanceId: 'inst-1',
            originalId: 'chronocat-main',
            originalPlatform: 'chronocat',
            originalUserId: '123456',
            id: 'chronocat-main',
            platform: 'onebot',
            userId: '123456',
            connection: 'webhook',
            path: '/satori/webhook',
          },
          submitting: false,
          submitError: '表单校验错误示例',
          requiresMigrationConfirm: true,
          localeOverride: 'zh-CN',
          onCancel: () => undefined,
          onSubmit: () => undefined,
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('表单校验错误示例');
    expect(formHtml).toContain('/satori/webhook');
    assertNoNestedButtons(formHtml);
  });
});

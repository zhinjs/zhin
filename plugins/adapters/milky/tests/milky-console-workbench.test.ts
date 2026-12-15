import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { milkyConsoleSpec } from '../src/console-spec.js';
import { createMilkyConsoleRpc } from '../src/console.js';
import MilkyConsolePage, { MilkyWorkbench, meta } from '../pages/index/index.js';
import { MILKY_WORKBENCH_MESSAGES } from '../pages/index/messages.js';
import { MilkyAccountForm } from '../pages/index/MilkyAccountForm.js';
import {
  buildMilkyAccountRows,
  buildMilkyApiPreview,
  buildMilkyEventPreview,
  buildMilkyScopeUrl,
  callConsoleRpc,
  createEmptyMilkyForm,
  generateMilkyToken,
  mutateMilkyAccount,
  normalizeMilkyDrift,
  normalizeMilkyEndpoints,
  normalizeMilkyStatus,
  testMilkyEndpoint,
  validateAndBuildMilkyPayload,
  writebackMilkyConfig,
} from '../pages/index/rpc.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/milky/tests');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(testsDir, '../package.json'));
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/console-ui/package.json'));
const { renderToStaticMarkup, renderToString } = consoleUiRequire('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
  renderToString: (element: React.ReactElement) => string;
};
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/console-ui/tailwind-classes');

function renderWorkbench(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  return renderToString(
    createElement(
      ConsoleUiI18nProvider,
      { locale },
      createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        createElement(MilkyConsolePage, { initialLocale: locale, ...props }),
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
        createElement(MilkyWorkbench, { initialLocale: locale, ...props }),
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

describe('Milky Console Workbench', () => {
  it('satisfies page meta permission & keyword contracts without section', () => {
    expect(meta.title).toBe('Milky');
    expect(meta.titleI18n?.en).toBe('Milky');
    expect(meta.requiredPermissions).toEqual(['milky:read']);
    expect((meta as { section?: string }).section).toBeUndefined();

    const keywordsMap = meta.keywords as Readonly<Record<string, readonly string[]>>;
    expect(keywordsMap['zh-CN']?.length).toBeGreaterThan(0);
    expect(keywordsMap.en?.length).toBeGreaterThan(0);
    for (const locale of ['zh-CN', 'en'] as const) {
      const list = keywordsMap[locale] ?? [];
      expect(list.some((item) => item.toLowerCase().includes('milky'))).toBe(false);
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
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        const findings = classifyClassList(match[1]);
        expect(findings, `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }
  });

  it('preserves console-spec fields, adds transport/intervals, and exposes non-sensitive extraStatus', async () => {
    const keys = milkyConsoleSpec.fields.map((field) => field.key);
    expect(keys).toEqual(
      expect.arrayContaining(['connection', 'baseUrl', 'path', 'reconnect_interval', 'heartbeat_interval', 'access_token']),
    );

    const rpc = createMilkyConsoleRpc(
      { has: () => false, use: () => { throw new Error('unused'); } },
      () => ({
        connection: 'wss',
        reconnect_interval: 8000,
        heartbeat_interval: 25000,
        commandPrefix: '$',
        access_token: 'secret-token-never-expose',
      }),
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
      principal: { id: 'owner', roles: ['owner'], permissions: ['milky:read'] },
      signal: new AbortController().signal,
    } as never) as {
      fields?: readonly { key: string }[];
      extra?: Record<string, unknown>;
    };

    expect(status.fields?.some((field) => field.key === 'commandPrefix')).toBe(true);
    expect(status.extra).toEqual({
      protocol: 'Milky v1',
      connection: 'wss',
      reconnect_interval: 8000,
      heartbeat_interval: 25000,
      defaultCommandPrefix: '$',
    });
    expect(JSON.stringify(status.extra)).not.toContain('secret-token-never-expose');
  });

  it('defensively normalizes empty {}, null, and malformed inputs without throwing', () => {
    for (const input of [{}, null, undefined, 'bad', 42]) {
      expect(normalizeMilkyStatus(input)).toEqual({});
      expect(normalizeMilkyEndpoints(input)).toEqual([]);
      expect(normalizeMilkyDrift(input)).toEqual({});
      expect(buildMilkyAccountRows(input as never, input as never, input as never)).toEqual([]);
    }
  });

  it('generates tokens via crypto.getRandomValues and validates 4 transport modes + identity replace', () => {
    const getRandomSpy = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const token = generateMilkyToken(16);
    expect(getRandomSpy).toHaveBeenCalledTimes(1);
    expect(token).toMatch(/^[0-9a-f]{32}$/u);
    getRandomSpy.mockRestore();

    expect(buildMilkyApiPreview('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000/api/{action}');
    expect(buildMilkyEventPreview('ws', 'http://127.0.0.1:3000', '')).toBe('ws://127.0.0.1:3000/event');
    expect(buildMilkyEventPreview('sse', 'https://milky.example.com', '')).toBe('https://milky.example.com/event');
    expect(buildMilkyEventPreview('webhook', 'http://127.0.0.1:3000', '/hook/milky', 'https://zhin.bot')).toBe(
      'https://zhin.bot/hook/milky',
    );
    expect(buildMilkyEventPreview('wss', 'http://127.0.0.1:3000', 'wss/milky', 'https://zhin.bot')).toBe(
      'wss://zhin.bot/wss/milky',
    );
    expect(buildMilkyScopeUrl('milky-bot 1')).toBe('/scope/milky/milky-bot%201');

    const ssePayload = validateAndBuildMilkyPayload(
      {
        mode: 'add',
        id: 'milky-sse',
        connection: 'sse',
        baseUrl: 'http://127.0.0.1:3000',
        path: '/milky/event',
        reconnectInterval: '4000',
        heartbeatInterval: '30000',
        accessToken: 'real-secret',
        commandPrefix: '',
      },
      'zh-CN',
    );
    expect(ssePayload.ok).toBe(true);
    if (ssePayload.ok) {
      expect(ssePayload.replacing).toBe(false);
      expect(ssePayload.values.connection).toBe('sse');
      expect(ssePayload.values.reconnect_interval).toBe('4000');
      expect(ssePayload.values.heartbeat_interval).toBeUndefined();
      expect(ssePayload.values.commandPrefix).toBe('');
    }

    const replaceWithMask = validateAndBuildMilkyPayload(
      {
        mode: 'edit',
        instanceId: 'inst-1',
        originalId: 'milky-old',
        id: 'milky-new',
        connection: 'wss',
        baseUrl: 'http://127.0.0.1:3000',
        path: '/milky/event',
        reconnectInterval: '',
        heartbeatInterval: '30000',
        accessToken: '••••••',
        commandPrefix: '/',
      },
      'en',
    );
    expect(replaceWithMask.ok).toBe(false);
  });

  it('parses RPC responses safely and sends canonical Console envelopes for endpoint.test and plugin actions', async () => {
    const calls: Array<{ type: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ type: String(body.type ?? ''), body });
      return new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true, latencyMs: 13 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const testResult = await testMilkyEndpoint('milky~bot-1');
    expect(testResult.connected).toBe(true);
    expect(calls[0]?.body).toMatchObject({
      type: 'endpoint.test',
      adapter: 'milky',
      endpointKey: 'milky~bot-1',
    });

    await mutateMilkyAccount('root/milky', 'import', {
      id: 'bot-1',
      start: true,
      expectedGeneration: 2,
      expectedRevision: 5,
      confirmMigration: true,
    });
    expect(calls[1]?.body).toMatchObject({
      type: 'plugin.root/milky.endpoint-import',
      data: { id: 'bot-1', start: true, expectedGeneration: 2, expectedRevision: 5, confirmMigration: true },
    });

    await writebackMilkyConfig('root/milky', ['bot-1'], 2);
    expect(calls[2]?.body).toMatchObject({
      type: 'plugin.root/milky.endpoint-writeback',
      data: { ids: ['bot-1'], expectedGeneration: 2 },
    });

    fetchMock.mockResolvedValueOnce(new Response('bad-gateway', { status: 502 }));
    await expect(callConsoleRpc('plugin.root/milky.status', {})).rejects.toThrow(/bad-gateway/u);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, data: { displayName: 'Milky' } }), { status: 200 }),
    );
    const res = await callConsoleRpc<{ displayName: string }>('plugin.root/milky.status', {});
    expect(res.displayName).toBe('Milky');
  });

  it('mounts safely with empty {} and null payloads using soft-card AdapterWorkbenchShell and AdapterEmptyGuide', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      for (const emptyProps of [
        { initialStatus: {}, initialEndpoints: {}, initialDrift: {} },
        { initialStatus: null, initialEndpoints: null, initialDrift: null },
      ]) {
        const ssr = renderWorkbench(emptyProps, locale);
        expect(ssr).toContain('data-slot="adapter-workbench-shell"');
        expect(ssr).toContain('data-slot="adapter-workbench-topbar"');
        expect(ssr).toContain('data-slot="adapter-empty-guide"');
        expect(ssr).not.toContain('data-slot="workbench-hero"');
        expect(ssr).not.toContain('data-slot="pipeline-flow"');
        expect(ssr).not.toContain('data-slot="master-detail-workbench"');
        expect(ssr).not.toContain('data-slot="bot-rail-item"');
        assertNoNestedButtons(ssr);

        const staticHtml = renderStaticWorkbench(emptyProps, locale);
        expect(collectDuplicateLongTextNodes(staticHtml)).toEqual([]);
        assertNoNestedButtons(staticHtml);
      }
    }

    const bareDefaultHtml = renderToString(createElement(MilkyConsolePage));
    expect(bareDefaultHtml.length).toBeGreaterThan(100);
    assertNoNestedButtons(bareDefaultHtml);
  });

  it('renders populated multi-account workbench, rail switches, probe results, capability matrix, and tab 2 guide without duplicates', () => {
    expect(Object.keys(MILKY_WORKBENCH_MESSAGES.en).sort()).toEqual(
      Object.keys(MILKY_WORKBENCH_MESSAGES['zh-CN']).sort(),
    );

    const status = {
      adapterKey: 'milky',
      displayName: 'Milky',
      canAdd: true,
      canRemove: true,
      extra: {
        protocol: 'Milky v1',
        connection: 'ws',
        reconnect_interval: 5000,
        heartbeat_interval: 30000,
        defaultCommandPrefix: '/',
      },
      configured: [
        {
          id: 'milky-ws',
          instanceId: 'inst-1',
          values: {
            connection: 'ws',
            baseUrl: 'http://127.0.0.1:3000',
            reconnect_interval: '5000',
            heartbeat_interval: '30000',
            access_token: '••••••',
            commandPrefix: '/',
          },
        },
        {
          id: 'milky-wss',
          instanceId: 'inst-2',
          values: {
            connection: 'wss',
            baseUrl: 'http://127.0.0.1:3001',
            path: '/milky/event',
            heartbeat_interval: '25000',
            access_token: '${MILKY_ACCESS_TOKEN}',
            commandPrefix: '',
          },
        },
      ],
      runtime: {
        generation: 4,
        revision: 9,
        canManage: true,
        canUpdate: true,
        canReplace: true,
        needsMigration: true,
        canMigrate: true,
        endpoints: [
          {
            endpointId: 'milky-ws',
            instanceId: 'inst-1',
            canonicalId: 'milky~milky-ws',
            identity: 'qq:10001',
            desiredEnabled: true,
            started: true,
            connected: true,
          },
          {
            endpointId: 'milky-wss',
            instanceId: 'inst-2',
            canonicalId: 'milky~milky-wss',
            identity: 'qq:10002',
            desiredEnabled: false,
            started: false,
            connected: false,
            error: 'Reverse WS token rejected',
          },
        ],
      },
    };

    const drift = {
      authority: 'snapshot' as const,
      canImport: true,
      canWriteback: true,
      entries: [
        { id: 'milky-ws', kind: 'changed' as const, fields: [{ path: 'baseUrl' }] },
        { id: 'milky-sse-seed', kind: 'config_only' as const },
      ],
    };

    const endpoints = [
      {
        id: 'milky~milky-ws',
        endpoint: { id: 'milky~milky-ws', adapter: 'milky' },
        name: 'milky-ws',
        adapter: 'milky',
        connected: true,
        status: 'online',
        transportState: 'open',
        messageStats: { sent: 22, received: 58 },
      },
    ];

    const rows = buildMilkyAccountRows(status, endpoints, drift);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.chatUrl).toBe('/scope/milky/milky-ws');
    expect(rows[1]?.chatUrl).toBe('/scope/milky/milky-wss');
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
              latencyMs: 16,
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
      expect(htmlFirst).toContain('/scope/milky/milky-ws');
      expect(htmlFirst).toContain('16 ms');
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
      expect(htmlSecond).toContain('/scope/milky/milky-wss');
      expect(htmlSecond).toContain('/milky/event');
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
      expect(htmlGuide).toContain('milky-sse-seed');
      expect(htmlGuide).toContain(MILKY_WORKBENCH_MESSAGES[locale].guideTitle);
      expect(collectDuplicateLongTextNodes(htmlGuide)).toEqual([]);
      assertNoNestedButtons(htmlGuide);
    }

    const formHtml = renderToString(
      createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        createElement(MilkyAccountForm, {
          initialForm: {
            ...createEmptyMilkyForm(status),
            mode: 'edit',
            instanceId: 'inst-1',
            originalId: 'milky-ws',
            id: 'milky-renamed',
            connection: 'webhook',
            path: '/milky/event',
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
    expect(formHtml).toContain('/milky/event');
    assertNoNestedButtons(formHtml);
  });
});

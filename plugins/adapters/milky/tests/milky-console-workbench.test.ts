import React, { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { PageChromeProvider } from '@zhin.js/console-ui';
import { describe, expect, it, vi } from 'vitest';
import { milkyConsoleSpec } from '../src/console-spec.js';
import { createMilkyConsoleRpc } from '../src/console.js';
import MilkyConsolePage, { MilkyWorkbench, meta } from '../pages/index/index.js';

(globalThis as { React?: typeof React }).React = React;
import {
  buildMilkyAccountRows,
  buildMilkyApiPreview,
  buildMilkyEventPreview,
  buildMilkyScopeUrl,
  callConsoleRpc,
  generateMilkyToken,
  validateAndBuildMilkyPayload,
} from '../pages/index/rpc.js';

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

describe('Milky Console Workbench', () => {
  it('satisfies page meta permission & keyword contracts', () => {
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

  it('parses RPC responses via res.text() + JSON.parse cleanly', async () => {
    const fetchMock = vi.fn(async () => new Response('bad-gateway', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(callConsoleRpc('plugin.root/milky.status', {})).rejects.toThrow(/bad-gateway/u);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, data: { displayName: 'Milky' } }), { status: 200 }),
    );
    const res = await callConsoleRpc<{ displayName: string }>('plugin.root/milky.status', {});
    expect(res.displayName).toBe('Milky');
    vi.unstubAllGlobals();
  });

  it('mounts safely with empty {} payloads via React renderToString without duplicate text nodes', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      const ssr = renderToString(
        createElement(
          PageChromeProvider,
          null,
          createElement(MilkyWorkbench, {
            initialStatus: {},
            initialEndpoints: [],
            initialDrift: {},
            initialLocale: locale,
          }),
        ),
      );
      expect(ssr.length).toBeGreaterThan(200);

      const staticHtml = renderToStaticMarkup(
        createElement(MilkyWorkbench, {
          initialStatus: {},
          initialEndpoints: [],
          initialDrift: {},
          initialLocale: locale,
        }),
      );
      expect(collectDuplicateLongTextNodes(staticHtml)).toEqual([]);
    }

    const bareDefaultHtml = renderToString(createElement(MilkyConsolePage));
    expect(bareDefaultHtml.length).toBeGreaterThan(100);
  });

  it('renders populated multi-account workbench with /scope/milky/<id> links and zero duplicate text', () => {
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
            canonicalId: 'milky:milky-ws',
            identity: 'qq:10001',
            enabled: true,
            started: true,
            connected: true,
          },
          {
            endpointId: 'milky-wss',
            instanceId: 'inst-2',
            canonicalId: 'milky:milky-wss',
            identity: 'qq:10002',
            enabled: false,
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

    const rows = buildMilkyAccountRows(status, [], drift);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.chatUrl).toBe('/scope/milky/milky-ws');
    expect(rows[1]?.chatUrl).toBe('/scope/milky/milky-wss');
    expect(rows[1]?.hasCommandPrefixOverride).toBe(true);
    expect(rows[1]?.commandPrefix).toBe('');

    for (const locale of ['zh-CN', 'en'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          PageChromeProvider,
          null,
          createElement(MilkyWorkbench, {
            initialStatus: status,
            initialEndpoints: [],
            initialDrift: drift,
            initialLocale: locale,
          }),
        ),
      );
      expect(html).toContain('/scope/milky/milky-ws');
      expect(html).toContain('/scope/milky/milky-wss');
      expect(collectDuplicateLongTextNodes(html)).toEqual([]);
    }
  });
});

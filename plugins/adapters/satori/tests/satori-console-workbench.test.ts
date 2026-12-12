import React, { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { PageChromeProvider } from '@zhin.js/console-ui';
import { describe, expect, it, vi } from 'vitest';
import { satoriConsoleSpec } from '../src/console-spec.js';
import { createSatoriConsoleRpc } from '../src/console.js';
import SatoriConsolePage, { SatoriWorkbench, meta } from '../pages/index/index.js';

(globalThis as { React?: typeof React }).React = React;
import {
  buildSatoriAccountRows,
  buildSatoriApiPreview,
  buildSatoriScopeUrl,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  callConsoleRpc,
  generateSatoriToken,
  validateAndBuildSatoriPayload,
} from '../pages/index/rpc.js';

function collectDuplicateLongTextNodes(html: string): string[] {
  // Strip <pre>...</pre> and <code>...</code> blocks matching layout-audit.mjs exclusions.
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

describe('Satori Console Workbench', () => {
  it('satisfies page meta permission & keyword contracts', () => {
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

  it('parses RPC responses safely via res.text() and JSON.parse and rejects malformed payloads', async () => {
    const fetchMock = vi.fn(async () => new Response('not-json', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(callConsoleRpc('plugin.root/satori.status', {})).rejects.toThrow(/not-json/u);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, data: { displayName: 'Satori' } }), { status: 200 }),
    );
    const res = await callConsoleRpc<{ displayName: string }>('plugin.root/satori.status', {});
    expect(res.displayName).toBe('Satori');
    vi.unstubAllGlobals();
  });

  it('mounts safely with empty {} payloads via React renderToString without duplicate text nodes', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      const ssr = renderToString(
        createElement(
          PageChromeProvider,
          null,
          createElement(SatoriWorkbench, {
            initialStatus: {},
            initialEndpoints: [],
            initialDrift: {},
            initialLocale: locale,
          }),
        ),
      );
      expect(ssr.length).toBeGreaterThan(200);

      const staticHtml = renderToStaticMarkup(
        createElement(SatoriWorkbench, {
          initialStatus: {},
          initialEndpoints: [],
          initialDrift: {},
          initialLocale: locale,
        }),
      );
      expect(collectDuplicateLongTextNodes(staticHtml)).toEqual([]);
    }

    const bareDefaultHtml = renderToString(createElement(SatoriConsolePage));
    expect(bareDefaultHtml.length).toBeGreaterThan(100);
  });

  it('renders populated multi-account workbench with /scope/satori/<id> links and zero duplicate text', () => {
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
            canonicalId: 'satori:chronocat-main',
            enabled: true,
            started: true,
            connected: true,
          },
          {
            endpointId: 'koishi-webhook',
            instanceId: 'inst-2',
            canonicalId: 'satori:koishi-webhook',
            enabled: false,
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

    const rows = buildSatoriAccountRows(status, [], drift);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.chatUrl).toBe('/scope/satori/chronocat-main');
    expect(rows[1]?.chatUrl).toBe('/scope/satori/koishi-webhook');
    expect(rows[1]?.hasCommandPrefixOverride).toBe(true);
    expect(rows[1]?.commandPrefix).toBe('');

    for (const locale of ['zh-CN', 'en'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          PageChromeProvider,
          null,
          createElement(SatoriWorkbench, {
            initialStatus: status,
            initialEndpoints: [],
            initialDrift: drift,
            initialLocale: locale,
          }),
        ),
      );
      expect(html).toContain('/scope/satori/chronocat-main');
      expect(html).toContain('/scope/satori/koishi-webhook');
      expect(collectDuplicateLongTextNodes(html)).toEqual([]);
    }
  });
});

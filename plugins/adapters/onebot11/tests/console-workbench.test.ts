import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import type { AdapterConsoleResources } from 'zhin.js/adapter';
import definition from '../adapters/onebot11/index.js';
import { Onebot11AccountDialog, Onebot11AccountForm } from '../pages/index/AccountDialog.js';
import { ONEBOT11_WORKBENCH_DICTIONARY } from '../pages/index/i18n.js';
import Onebot11ConsolePage, { meta } from '../pages/index/index.js';
import {
  WorkbenchRpcError,
  buildScopeChatHref,
  callConsoleRpc,
  callPluginRpc,
  generateSecureToken,
  previewCallbackUrl,
} from '../pages/index/rpc.js';
import { createOnebot11ConsoleRpc } from '../src/console.js';
import { onebot11ConsoleSpec } from '../src/console-spec.js';
import { runtimeCommandFixture } from '../../napcat/tests/runtime-command-fixture.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/onebot11/tests');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(path.resolve(testsDir, '../package.json'));
const tailwindClassesPath = pkgRequire.resolve('@zhin.js/ui/tailwind-classes');

function findDuplicateLeafTexts(html: string): string[] {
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
  return [...counts.entries()].filter(([, n]) => n > 1).map(([t]) => t);
}

function assertNoNestedButtons(html: string): void {
  let depth = 0;
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) break;
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) break;
    const rawTag = html.slice(lt + 1, gt).trim();
    const closing = rawTag.startsWith('/');
    const nameToken = (closing ? rawTag.slice(1) : rawTag).split(/[\s/]/u, 1)[0]?.toLowerCase() ?? '';
    const selfClosing = rawTag.endsWith('/');
    if (nameToken === 'button' && !selfClosing) {
      if (closing) {
        depth -= 1;
        expect(depth).toBeGreaterThanOrEqual(0);
      } else {
        expect(depth, `nested <button> detected near index ${lt}`).toBe(0);
        depth += 1;
      }
    }
    pos = gt + 1;
  }
  expect(depth).toBe(0);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OneBot 11 Console Workbench', () => {
  it('satisfies metadata contract, client-only isolation, and Console-scale Tailwind rules', async () => {
    expect(meta.requiredPermissions).toEqual(['onebot11:read']);
    expect((meta as { section?: unknown }).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(meta.title.toLowerCase());
    expect(meta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(
      (meta.titleI18n?.en ?? meta.title).toLowerCase(),
    );

    const { classifyClassList } = (await import(tailwindClassesPath)) as {
      classifyClassList: (value: string) => { token: string; finding: { rule: string; message: string } }[];
    };

    const pagesDir = path.resolve(process.cwd(), 'plugins/adapters/onebot11/pages/index');
    const files = fs.readdirSync(pagesDir).filter((file) => /\.(?:ts|tsx)$/u.test(file));
    expect(files).not.toContain('index.ts');
    const classLiteralRe = /className\s*=\s*["']([^"']+)["']/gu;
    for (const file of files) {
      const content = fs.readFileSync(path.join(pagesDir, file), 'utf8');
      expect(content).not.toMatch(/\bMath\.random\b/u);
      expect(content).not.toMatch(/from\s+['"]node:/u);
      expect(content).not.toContain('AdapterConsolePage');
      expect(content).not.toMatch(/\b(?:WorkbenchHero|PipelineFlow|MasterDetailWorkbench|BotRailItem)\b/u);
      expect(content).not.toMatch(/<(?:select|button|input|textarea|table|dialog)\b/u);
      expect(content).not.toMatch(/\b(?:p|m|gap)-(?:0\.5|1\.5|2\.5|7|9|11|13|14|15)\b/u);

      let match: RegExpExecArray | null;
      while ((match = classLiteralRe.exec(content)) !== null) {
        expect(classifyClassList(match[1]!), `${file}: invalid className "${match[1]}"`).toEqual([]);
      }
    }

    const rpcSource = fs.readFileSync(path.join(pagesDir, 'rpc.ts'), 'utf8');
    expect(rpcSource).toContain('apiFetch');
    expect(rpcSource).toContain('handleUnauthorized');
    expect(rpcSource).toContain('resolvePluginId');
    expect(rpcSource).toContain('res.text()');
    expect(rpcSource).toContain('JSON.parse');
  });

  it('generates CSPRNG tokens via crypto.getRandomValues and sends canonical Console RPC envelopes', async () => {
    const token = generateSecureToken(24);
    expect(token).toMatch(/^[0-9a-f]{48}$/u);
    expect(previewCallbackUrl('/onebot/v11/ws')).toBe('ws://127.0.0.1:8086/onebot/v11/ws');
    expect(buildScopeChatHref('llonebot#1')).toBe('/scope/onebot11/llonebot%231');

    vi.stubGlobal('crypto', {});
    expect(() => generateSecureToken()).toThrow(/crypto\.getRandomValues/u);

    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ success: true, data: { connected: true, latencyMs: 8 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const testRes = await callConsoleRpc<{ connected?: boolean }>('endpoint.test', {
      adapter: 'onebot11',
      endpointKey: 'root:onebot11:llonebot',
    });
    expect(testRes.connected).toBe(true);
    expect(calls[0]).toMatchObject({
      type: 'endpoint.test',
      adapter: 'onebot11',
      endpointKey: 'root:onebot11:llonebot',
    });

    await callPluginRpc('root/onebot11', 'endpoint-writeback', { ids: ['llonebot'] });
    expect(calls[1]).toMatchObject({
      type: 'plugin.root/onebot11.endpoint-writeback',
      data: { ids: ['llonebot'] },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json', { status: 500 })),
    );
    await expect(callConsoleRpc('endpoint.list')).rejects.toMatchObject({
      code: 'invalid_response',
      status: 500,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 401 })),
    );
    await expect(callPluginRpc('root/onebot11', 'status')).rejects.toBeInstanceOf(WorkbenchRpcError);
  });

  it('preserves console-spec fields and CAS endpoint-add/update/replace lifecycle', async () => {
    const fieldKeys = onebot11ConsoleSpec.fields.map((f) => f.key);
    expect(fieldKeys).toEqual(
      expect.arrayContaining([
        'connection',
        'url',
        'path',
        'reconnect_interval',
        'heartbeat_interval',
        'access_token',
      ]),
    );

    const f = await runtimeCommandFixture(definition, 'onebot11', { id: 'baseline' });
    const rpc = createOnebot11ConsoleRpc({} as AdapterConsoleResources, () => undefined);
    const call = {
      owner: rootPluginId(),
      signal: new AbortController().signal,
      runtime: {
        owner: rootPluginId(),
        generation: 1,
        operator: true,
        project: () => ({
          $ownedAdapterDirectory: 'zhin.owned-adapter-directory/1',
          owner: rootPluginId(),
          adapters: () => [f.harness.adapter],
          adapter: (id: unknown) => (f.harness.adapter.descriptor.id === id ? f.harness.adapter : undefined),
        }),
      },
    } as unknown as PluginConsoleRpcCall;

    const status = (await rpc.methods.get('status')!.handler({}, call)) as {
      readonly fields: readonly { readonly key: string }[];
      readonly runtime: { readonly generation: number; readonly revision: number | null };
    };
    expect(status.fields.some((fld) => fld.key === 'commandPrefix')).toBe(true);
    expect(status.fields.some((fld) => fld.key === 'connection')).toBe(true);

    const addRes = (await rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'ob11-main',
        values: {
          connection: 'ws',
          url: 'ws://127.0.0.1:3001',
          reconnect_interval: '3000',
          heartbeat_interval: '25000',
          access_token: 'ob11-secret',
          commandPrefix: '#',
        },
        expectedGeneration: status.runtime.generation,
        expectedRevision: status.runtime.revision,
      },
      call,
    )) as { readonly runtime: { readonly generation: number; readonly revision: number | null; readonly endpoints: readonly { instanceId: string }[] } };

    const instanceId = addRes.runtime.endpoints[0]!.instanceId;
    const afterAdd = (await rpc.methods.get('status')!.handler({}, call)) as {
      readonly configured: readonly { readonly values: Record<string, string> }[];
    };
    expect(afterAdd.configured[0]?.values.access_token).toBe('••••••');
    expect(JSON.stringify(afterAdd)).not.toContain('ob11-secret');

    await expect(
      rpc.methods.get('endpoint-update')!.handler(
        {
          instanceId,
          values: { heartbeat_interval: '20000' },
          expectedGeneration: addRes.runtime.generation,
          expectedRevision: (addRes.runtime.revision ?? 0) + 10,
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    const replaceRes = (await rpc.methods.get('endpoint-replace')!.handler(
      {
        instanceId,
        id: 'ob11-reverse',
        values: { connection: 'wss', path: '/onebot/v11/ws', heartbeat_interval: '30000' },
        expectedGeneration: addRes.runtime.generation,
        expectedRevision: addRes.runtime.revision,
      },
      call,
    )) as { readonly runtime: { readonly endpoints: readonly { endpointId: string }[] } };
    expect(replaceRes.runtime.endpoints.some((e) => e.endpointId === 'ob11-reverse')).toBe(true);
  });

  it('mounts safely with empty {}, null, and no props using AdapterWorkbenchShell and AdapterEmptyGuide', () => {
    const bareHtml = renderToString(React.createElement(Onebot11ConsolePage));
    expect(bareHtml).toContain('zhin-onebot11-wb');
    expect(bareHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(bareHtml).toContain('data-slot="adapter-empty-guide"');
    expect(bareHtml).not.toContain('data-slot="workbench-hero"');
    expect(bareHtml).not.toContain('data-slot="pipeline-flow"');
    expect(bareHtml).not.toContain('data-slot="master-detail-workbench"');
    assertNoNestedButtons(bareHtml);
    expect(findDuplicateLeafTexts(bareHtml)).toEqual([]);

    for (const emptyProps of [
      { initialStatus: {}, initialEndpoints: {}, initialDrift: {} },
      { initialStatus: null, initialEndpoints: null, initialDrift: null },
    ]) {
      const html = renderToString(
        React.createElement(
          ConsoleUiI18nProvider,
          { locale: 'zh-CN' },
          React.createElement(
            PageChromeProvider,
            { store: createPageChromeStore() },
            React.createElement(Onebot11ConsolePage, emptyProps),
          ),
        ),
      );
      expect(html).toContain('zhin-onebot11-wb');
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).toContain('/onebot/v11/ws');
      assertNoNestedButtons(html);
      expect(findDuplicateLeafTexts(html)).toEqual([]);
    }
  });

  it('renders populated AdapterAccountCard grid, Switch, inline probe, /scope/onebot11 link, Tab 2 reference & drift, and Drawer form alerts cleanly', () => {
    const populatedProps = {
      initialStatus: {
        canRemove: true,
        runtime: {
          adapterId: 'onebot11:default',
          generation: 1,
          revision: 2,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          mutableFields: ['connection', 'url', 'path'],
          identityFields: ['id'],
          endpoints: [
            {
              instanceId: 'ob11-1',
              endpointId: 'llonebot',
              canonicalId: 'root:onebot11:llonebot',
              desiredEnabled: true,
              epoch: 1,
              started: true,
              admitted: true,
              startAttempt: 0,
            },
            {
              instanceId: 'ob11-2',
              endpointId: 'lagrange',
              canonicalId: 'root:onebot11:lagrange',
              desiredEnabled: false,
              epoch: 1,
              started: false,
              admitted: false,
              startAttempt: 0,
            },
          ],
        },
        configured: [
          {
            id: 'llonebot',
            instanceId: 'ob11-1',
            values: { connection: 'ws', url: 'ws://127.0.0.1:3001', heartbeat_interval: '28000', reconnect_interval: '4000', access_token: '••••••' },
          },
          {
            id: 'lagrange',
            instanceId: 'ob11-2',
            values: { connection: 'wss', path: '/onebot/v11/ws' },
          },
        ],
      },
      initialEndpoints: {
        endpoints: [
          {
            endpoint: { id: 'root:onebot11:llonebot', adapter: 'onebot11' },
            name: 'llonebot',
            adapter: 'onebot11',
            connected: true,
            status: 'online',
            messageStats: { sent: 9, received: 27 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        revision: 2,
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'legacy-ob11', kind: 'config_only' }],
        unverified: [],
      },
      initialTestFeedback: {
        'ob11-1:1': {
          connected: true,
          reachable: true,
          latencyMs: 9,
          phase: 'online',
          transportState: 'open',
          message: 'Bearer Token 校验通过',
        },
      },
    };

    const zhHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(Onebot11ConsolePage, populatedProps),
        ),
      ),
    );
    expect(zhHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(zhHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(zhHtml).not.toContain('data-slot="bot-rail-item"');
    expect(zhHtml).toContain('role="switch"');
    expect(zhHtml).toContain('/scope/onebot11/llonebot');
    expect(zhHtml).toContain('lagrange');
    expect(zhHtml).toContain('9 ms');
    expect(zhHtml).toContain('Bearer Token 校验通过');
    expect(zhHtml).toContain('28000 ms');
    expect(zhHtml).toContain('4000 ms');
    assertNoNestedButtons(zhHtml);
    expect(findDuplicateLeafTexts(zhHtml)).toEqual([]);

    const enRefHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'en' },
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(Onebot11ConsolePage, {
            ...populatedProps,
            localeOverride: 'en',
            initialTab: 'reference',
          }),
        ),
      ),
    );
    expect(enRefHtml).toContain(ONEBOT11_WORKBENCH_DICTIONARY['协议客户端配置参考']);
    expect(enRefHtml).toContain('/onebot/v11/ws');
    expect(enRefHtml).toContain('legacy-ob11');
    expect(enRefHtml).toContain('Import &amp; Start');
    assertNoNestedButtons(enRefHtml);
    expect(findDuplicateLeafTexts(enRefHtml)).toEqual([]);

    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(Onebot11AccountForm, {
          formId: 'test-ob11-form',
          mode: 'edit',
          values: {
            id: 'ob11-renamed',
            connection: 'wss',
            url: 'ws://127.0.0.1:3001',
            path: '/onebot/v11/ws',
            access_token: '••••••',
            reconnect_interval: '5000',
            heartbeat_interval: '30000',
            commandPrefix: '',
          },
          originalId: 'llonebot',
          hadToken: true,
          busy: false,
          error: '校验错误示例',
          t: (zh) => zh,
          onChange: () => undefined,
          onClearError: () => undefined,
          onSetLocalError: () => undefined,
          onSubmitForm: async () => undefined,
        }),
      ),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('校验错误示例');
    expect(formHtml).toContain('endpoint-replace');
    expect(formHtml).toContain('/onebot/v11/ws');
    assertNoNestedButtons(formHtml);

    expect(() =>
      renderToString(
        React.createElement(
          ConsoleUiI18nProvider,
          { locale: 'zh-CN' },
          React.createElement(Onebot11AccountDialog, {
            open: false,
            onOpenChange: () => undefined,
            editor: undefined,
            busy: false,
            t: (zh) => zh,
            onSubmit: async () => undefined,
          }),
        ),
      ),
    ).not.toThrow();
  });

  it('marks access_token as secret in onebot11ConsoleSpec', () => {
    const tokenField = onebot11ConsoleSpec.fields.find((f) => f.key === 'access_token');
    expect(tokenField?.secret).toBe(true);
  });
});

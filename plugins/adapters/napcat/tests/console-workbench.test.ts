import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import type { AdapterConsoleResources } from 'zhin.js/adapter';
import definition from '../adapters/napcat/index.js';
import { NapcatAccountDialog, NapcatAccountForm } from '../pages/index/AccountDialog.js';
import { NAPCAT_WORKBENCH_DICTIONARY } from '../pages/index/i18n.js';
import NapcatConsolePage, { meta } from '../pages/index/index.js';
import {
  WorkbenchRpcError,
  buildScopeChatHref,
  callConsoleRpc,
  callPluginRpc,
  generateSecureToken,
  previewCallbackUrl,
} from '../pages/index/rpc.js';
import { createNapcatConsoleRpc } from '../src/console.js';
import { napcatConsoleSpec } from '../src/console-spec.js';
import { runtimeCommandFixture } from './runtime-command-fixture.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/napcat/tests');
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

describe('NapCat Console Workbench', () => {
  it('satisfies metadata contract, client-only isolation, and Console-scale Tailwind rules', async () => {
    expect(meta.requiredPermissions).toEqual(['napcat:read']);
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

    const pagesDir = path.resolve(process.cwd(), 'plugins/adapters/napcat/pages/index');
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
    expect(previewCallbackUrl('/napcat/ws', 'ws')).toBe('ws://127.0.0.1:8086/napcat/ws');
    expect(previewCallbackUrl('/napcat/event', 'http')).toBe('http://127.0.0.1:8086/napcat/event');
    expect(buildScopeChatHref('bot#1/a')).toBe('/scope/napcat/bot%231%2Fa');

    vi.stubGlobal('crypto', {});
    expect(() => generateSecureToken()).toThrow(/crypto\.getRandomValues/u);

    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ success: true, data: { connected: true, latencyMs: 11 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const res = await callConsoleRpc<{ connected?: boolean }>('endpoint.test', {
      adapter: 'napcat',
      endpointKey: 'root:napcat:bot-1',
    });
    expect(res.connected).toBe(true);
    expect(calls[0]).toMatchObject({
      type: 'endpoint.test',
      adapter: 'napcat',
      endpointKey: 'root:napcat:bot-1',
    });

    await callPluginRpc('root/napcat', 'endpoint-import', { id: 'legacy-yaml', start: true });
    expect(calls[1]).toMatchObject({
      type: 'plugin.root/napcat.endpoint-import',
      data: { id: 'legacy-yaml', start: true },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>502 Bad Gateway</html>', { status: 502 })),
    );
    await expect(callConsoleRpc('endpoint.list')).rejects.toMatchObject({
      code: 'invalid_response',
      status: 502,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 401 })),
    );
    await expect(callPluginRpc('root/napcat', 'status')).rejects.toBeInstanceOf(WorkbenchRpcError);
  });

  it('preserves console-spec fields and CAS endpoint-add/update/replace lifecycle', async () => {
    const fieldKeys = napcatConsoleSpec.fields.map((f) => f.key);
    expect(fieldKeys).toEqual(
      expect.arrayContaining([
        'connection',
        'url',
        'path',
        'http_url',
        'post_path',
        'reconnect_interval',
        'heartbeat_interval',
        'poll_interval',
        'access_token',
      ]),
    );

    const f = await runtimeCommandFixture(definition, 'napcat', { id: 'baseline' });
    const rpc = createNapcatConsoleRpc({} as AdapterConsoleResources, () => undefined);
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
        id: 'nc-1',
        values: {
          connection: 'wss',
          path: '/napcat/ws',
          heartbeat_interval: '25000',
          access_token: 'super-secret-token',
          commandPrefix: '/',
        },
        expectedGeneration: status.runtime.generation,
        expectedRevision: status.runtime.revision,
      },
      call,
    )) as { readonly runtime: { readonly generation: number; readonly revision: number | null; readonly endpoints: readonly { instanceId: string; endpointId: string }[] } };

    expect(addRes.runtime.endpoints).toHaveLength(1);
    const instanceId = addRes.runtime.endpoints[0]!.instanceId;

    const afterAddStatus = (await rpc.methods.get('status')!.handler({}, call)) as {
      readonly configured: readonly { readonly id: string; readonly values: Record<string, string> }[];
    };
    expect(afterAddStatus.configured[0]?.values.access_token).toBe('••••••');
    expect(JSON.stringify(afterAddStatus)).not.toContain('super-secret-token');

    await expect(
      rpc.methods.get('endpoint-update')!.handler(
        {
          instanceId,
          values: { heartbeat_interval: '15000' },
          expectedGeneration: addRes.runtime.generation,
          expectedRevision: (addRes.runtime.revision ?? 0) + 99,
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    await expect(
      rpc.methods.get('endpoint-replace')!.handler(
        {
          instanceId,
          id: 'nc-renamed',
          values: { connection: 'wss', path: '/napcat/ws', access_token: '••••••' },
          expectedGeneration: addRes.runtime.generation,
          expectedRevision: addRes.runtime.revision,
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    const replaceRes = (await rpc.methods.get('endpoint-replace')!.handler(
      {
        instanceId,
        id: 'nc-renamed',
        values: { connection: 'http', http_url: 'http://127.0.0.1:3000', post_path: '/napcat/event', poll_interval: '20000' },
        expectedGeneration: addRes.runtime.generation,
        expectedRevision: addRes.runtime.revision,
      },
      call,
    )) as { readonly runtime: { readonly endpoints: readonly { endpointId: string }[] } };
    expect(replaceRes.runtime.endpoints.some((e) => e.endpointId === 'nc-renamed')).toBe(true);
  });

  it('mounts safely with empty {}, null, and no props using AdapterWorkbenchShell and AdapterEmptyGuide', () => {
    const bareHtml = renderToString(React.createElement(NapcatConsolePage));
    expect(bareHtml).toContain('zhin-napcat-wb');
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
            React.createElement(NapcatConsolePage, emptyProps),
          ),
        ),
      );
      expect(html).toContain('zhin-napcat-wb');
      expect(html).toContain('data-slot="adapter-workbench-shell"');
      expect(html).toContain('data-slot="adapter-empty-guide"');
      expect(html).toContain('/napcat/ws');
      assertNoNestedButtons(html);
      expect(findDuplicateLeafTexts(html)).toEqual([]);
    }
  });

  it('renders populated AdapterAccountCard grid, Switch, inline probe, /scope/napcat link, Tab 2 reference & drift, and Drawer form alerts cleanly', () => {
    const populatedProps = {
      initialStatus: {
        canRemove: true,
        runtime: {
          adapterId: 'napcat:default',
          generation: 2,
          revision: 5,
          needsMigration: true,
          canManage: true,
          canMigrate: true,
          canUpdate: true,
          canReplace: true,
          mutableFields: ['connection', 'url', 'path'],
          identityFields: ['id'],
          endpoints: [
            {
              instanceId: 'inst-1',
              endpointId: 'qq-bot-1',
              canonicalId: 'root:napcat:qq-bot-1',
              desiredEnabled: true,
              epoch: 1,
              started: true,
              admitted: true,
              startAttempt: 0,
            },
            {
              instanceId: 'inst-2',
              endpointId: 'qq-bot-2',
              canonicalId: 'root:napcat:qq-bot-2',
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
            id: 'qq-bot-1',
            instanceId: 'inst-1',
            values: { connection: 'wss', path: '/napcat/ws', heartbeat_interval: '25000', access_token: '••••••' },
          },
          {
            id: 'qq-bot-2',
            instanceId: 'inst-2',
            values: { connection: 'http', http_url: 'http://127.0.0.1:3000', post_path: '/napcat/event', poll_interval: '20000' },
          },
        ],
      },
      initialEndpoints: {
        endpoints: [
          {
            endpoint: { id: 'root:napcat:qq-bot-1', adapter: 'napcat' },
            name: 'qq-bot-1',
            adapter: 'napcat',
            connected: true,
            status: 'online',
            messageStats: { sent: 12, received: 34 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        revision: 5,
        canImport: true,
        canWriteback: true,
        entries: [
          { id: 'legacy-yaml', kind: 'config_only' },
          { id: 'qq-bot-1', kind: 'snapshot_only', origin: 'console' },
        ],
        unverified: [{ id: 'qq-bot-1', paths: ['access_token'] }],
      },
      initialTestFeedback: {
        'inst-1:1': {
          connected: true,
          reachable: true,
          latencyMs: 14,
          phase: 'online',
          transportState: 'open',
          message: 'WS 握手连通正常',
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
          React.createElement(NapcatConsolePage, populatedProps),
        ),
      ),
    );
    expect(zhHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(zhHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(zhHtml).not.toContain('data-slot="bot-rail-item"');
    expect(zhHtml).toContain('role="switch"');
    expect(zhHtml).toContain('/scope/napcat/qq-bot-1');
    expect(zhHtml).toContain('qq-bot-2');
    expect(zhHtml).toContain('14 ms');
    expect(zhHtml).toContain('WS 握手连通正常');
    expect(zhHtml).toContain('25000 ms');
    assertNoNestedButtons(zhHtml);
    expect(findDuplicateLeafTexts(zhHtml)).toEqual([]);

    // English Tab 2 reference & drift
    const enRefHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'en' },
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(NapcatConsolePage, {
            ...populatedProps,
            localeOverride: 'en',
            initialTab: 'reference',
          }),
        ),
      ),
    );
    expect(enRefHtml).toContain(NAPCAT_WORKBENCH_DICTIONARY['协议客户端配置参考']);
    expect(enRefHtml).toContain('legacy-yaml');
    expect(enRefHtml).toContain('Import &amp; Start');
    expect(enRefHtml).toContain(NAPCAT_WORKBENCH_DICTIONARY['写回配置']);
    expect(enRefHtml).toContain('websocketClients');
    assertNoNestedButtons(enRefHtml);
    expect(findDuplicateLeafTexts(enRefHtml)).toEqual([]);

    // WorkbenchDrawer + Form with error alert + endpoint-replace warning
    const formHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'zh-CN' },
        React.createElement(NapcatAccountForm, {
          formId: 'test-napcat-form',
          mode: 'edit',
          values: {
            id: 'nc-renamed',
            connection: 'wss',
            url: 'ws://127.0.0.1:3001',
            path: '/napcat/ws',
            http_url: 'http://127.0.0.1:3000',
            post_path: '/napcat/event',
            access_token: '••••••',
            reconnect_interval: '5000',
            heartbeat_interval: '30000',
            poll_interval: '30000',
            commandPrefix: '',
          },
          originalId: 'nc-main',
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
    expect(formHtml).toContain('/napcat/ws');
    assertNoNestedButtons(formHtml);

    expect(() =>
      renderToString(
        React.createElement(
          ConsoleUiI18nProvider,
          { locale: 'zh-CN' },
          React.createElement(NapcatAccountDialog, {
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
});

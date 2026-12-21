import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import type { AdapterConsoleResources } from 'zhin.js/adapter';
import definition from '../adapters/onebot12/index.js';
import { Onebot12AccountDialog, Onebot12AccountForm, validateOnebot12Form } from '../pages/index/AccountDialog.js';
import { ONEBOT12_WORKBENCH_DICTIONARY } from '../pages/index/i18n.js';
import Onebot12ConsolePage, { meta } from '../pages/index/index.js';
import {
  WorkbenchRpcError,
  buildScopeChatHref,
  callConsoleRpc,
  callPluginRpc,
  generateSecureToken,
  previewCallbackUrl,
} from '../pages/index/rpc.js';
import { createOnebot12ConsoleRpc } from '../src/console.js';
import { onebot12ConsoleSpec } from '../src/console-spec.js';
import { runtimeCommandFixture } from '../../napcat/tests/runtime-command-fixture.js';

const testsDir = typeof __dirname === 'string'
  ? __dirname
  : path.resolve(process.cwd(), 'plugins/adapters/onebot12/tests');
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

describe('OneBot 12 Console Workbench', () => {
  it('satisfies metadata contract, client-only isolation, and Console-scale Tailwind rules', async () => {
    expect(meta.requiredPermissions).toEqual(['onebot12:read']);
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

    const pagesDir = path.resolve(process.cwd(), 'plugins/adapters/onebot12/pages/index');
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
    expect(previewCallbackUrl('/onebot/v12/ws', 'ws')).toBe('ws://127.0.0.1:8086/onebot/v12/ws');
    expect(previewCallbackUrl('/onebot/v12/webhook', 'http')).toBe('http://127.0.0.1:8086/onebot/v12/webhook');
    expect(buildScopeChatHref('ob12#qq')).toBe('/scope/onebot12/ob12%23qq');

    vi.stubGlobal('crypto', {});
    expect(() => generateSecureToken()).toThrow(/crypto\.getRandomValues/u);

    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ success: true, data: { connected: true, latencyMs: 12 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const testRes = await callConsoleRpc<{ connected?: boolean }>('endpoint.test', {
      adapter: 'onebot12',
      endpointKey: 'root:onebot12:ob12-qq',
    });
    expect(testRes.connected).toBe(true);
    expect(calls[0]).toMatchObject({
      type: 'endpoint.test',
      adapter: 'onebot12',
      endpointKey: 'root:onebot12:ob12-qq',
    });
    expect(typeof calls[0]?.requestId).toBe('string');

    await callPluginRpc('root/onebot12', 'endpoint-add', { id: 'ob12-new' });
    expect(calls[1]).toMatchObject({
      type: 'plugin.root/onebot12.endpoint-add',
      data: { id: 'ob12-new' },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Gateway Timeout', { status: 504 })),
    );
    await expect(callConsoleRpc('endpoint.list')).rejects.toMatchObject({
      code: 'invalid_response',
      status: 504,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 401 })),
    );
    await expect(callPluginRpc('root/onebot12', 'status')).rejects.toBeInstanceOf(WorkbenchRpcError);
  });

  it('preserves console-spec fields and CAS endpoint-add/update/replace lifecycle across platform/userId identity', async () => {
    const fieldKeys = onebot12ConsoleSpec.fields.map((f) => f.key);
    expect(fieldKeys).toEqual(
      expect.arrayContaining([
        'connection',
        'platform',
        'userId',
        'url',
        'path',
        'api_url',
        'reconnect_interval',
        'heartbeat_interval',
        'access_token',
      ]),
    );

    const f = await runtimeCommandFixture(definition, 'onebot12', { id: 'baseline', platform: 'qq', userId: '0' });
    const rpc = createOnebot12ConsoleRpc({} as AdapterConsoleResources, () => undefined);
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
      readonly runtime: {
        readonly generation: number;
        readonly revision: number | null;
        readonly identityFields: readonly string[];
      };
    };
    expect(status.fields.some((fld) => fld.key === 'commandPrefix')).toBe(true);
    expect(status.runtime.identityFields).toEqual(['id', 'platform', 'userId']);

    const addRes = (await rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'ob12-qq',
        values: {
          connection: 'ws',
          platform: 'qq',
          userId: '10086',
          url: 'ws://127.0.0.1:6700',
          access_token: 'ob12-secret',
          commandPrefix: '/',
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
    expect(JSON.stringify(afterAdd)).not.toContain('ob12-secret');

    await expect(
      rpc.methods.get('endpoint-update')!.handler(
        {
          instanceId,
          values: { heartbeat_interval: '25000' },
          expectedGeneration: addRes.runtime.generation,
          expectedRevision: (addRes.runtime.revision ?? 0) + 5,
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    const replaceRes = (await rpc.methods.get('endpoint-replace')!.handler(
      {
        instanceId,
        id: 'ob12-wechat',
        values: {
          connection: 'webhook',
          platform: 'wechat',
          userId: 'wxid_bot_1',
          path: '/onebot/v12/webhook',
          api_url: 'http://127.0.0.1:5700',
        },
        expectedGeneration: addRes.runtime.generation,
        expectedRevision: addRes.runtime.revision,
      },
      call,
    )) as { readonly runtime: { readonly endpoints: readonly { endpointId: string }[] } };
    expect(replaceRes.runtime.endpoints.some((e) => e.endpointId === 'ob12-wechat')).toBe(true);
  });

  it('mounts safely with empty {}, null, and no props using AdapterWorkbenchShell and AdapterEmptyGuide', () => {
    const bareHtml = renderToString(React.createElement(Onebot12ConsolePage));
    expect(bareHtml).toContain('zhin-onebot12-wb');
    expect(bareHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(bareHtml).toContain('data-slot="adapter-empty-guide"');
    expect(bareHtml).not.toContain('data-slot="workbench-hero"');
    expect(bareHtml).not.toContain('data-slot="pipeline-flow"');
    expect(bareHtml).not.toContain('data-slot="master-detail-workbench"');
    expect(bareHtml).toContain('OneBot 12 协议客户端参考');
    assertNoNestedButtons(bareHtml);
    expect(findDuplicateLeafTexts(bareHtml)).toEqual([]);

    const emptyHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot12ConsolePage, {
          initialStatus: {},
          initialEndpoints: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('zhin-onebot12-wb');
    expect(emptyHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(emptyHtml).toContain('data-slot="adapter-empty-guide"');
    assertNoNestedButtons(emptyHtml);
    expect(findDuplicateLeafTexts(emptyHtml)).toEqual([]);

    const nullHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot12ConsolePage, {
          initialStatus: null,
          initialEndpoints: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('zhin-onebot12-wb');
    expect(nullHtml).toContain('data-slot="adapter-workbench-shell"');
    assertNoNestedButtons(nullHtml);
    expect(findDuplicateLeafTexts(nullHtml)).toEqual([]);
  });

  it('renders populated AdapterAccountCard grid, Switch, inline probe, /scope/onebot12 link, Tab 2 reference & drift, and Drawer form alerts cleanly', () => {
    const populatedProps = {
      initialStatus: {
        canRemove: true,
        runtime: {
          adapterId: 'onebot12:default',
          generation: 2,
          revision: 4,
          needsMigration: false,
          canManage: true,
          canMigrate: false,
          canUpdate: true,
          canReplace: true,
          mutableFields: ['connection', 'url', 'path', 'api_url'],
          identityFields: ['id', 'platform', 'userId'],
          endpoints: [
            {
              instanceId: 'ob12-1',
              endpointId: 'ob12-qq',
              canonicalId: 'root:onebot12:ob12-qq',
              desiredEnabled: true,
              epoch: 1,
              started: true,
              admitted: true,
              startAttempt: 0,
            },
            {
              instanceId: 'ob12-2',
              endpointId: 'ob12-wh',
              canonicalId: 'root:onebot12:ob12-wh',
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
            id: 'ob12-qq',
            instanceId: 'ob12-1',
            values: {
              connection: 'ws',
              platform: 'qq',
              userId: '10001',
              url: 'ws://127.0.0.1:6700',
              access_token: '••••••',
              heartbeat_interval: '30000',
              reconnect_interval: '5000',
            },
          },
          {
            id: 'ob12-wh',
            instanceId: 'ob12-2',
            values: {
              connection: 'webhook',
              platform: 'wechat',
              userId: 'wx_2',
              path: '/onebot/v12/webhook',
              api_url: 'http://127.0.0.1:5700',
            },
          },
        ],
      },
      initialEndpoints: {
        endpoints: [
          {
            endpoint: { id: 'root:onebot12:ob12-qq', adapter: 'onebot12' },
            name: 'ob12-qq',
            adapter: 'onebot12',
            connected: true,
            status: 'online',
            messageStats: { sent: 14, received: 29 },
          },
        ],
      },
      initialDrift: {
        authority: 'snapshot',
        revision: 4,
        canImport: true,
        canWriteback: true,
        entries: [{ id: 'legacy-ob12', kind: 'config_only' }],
        unverified: [],
      },
      initialTestFeedback: {
        key: 'ob12-1:1',
        ok: true,
        latencyMs: 11,
        message: 'OneBot v12 action ping ok',
      },
    } as const;

    const runtimeHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot12ConsolePage, { ...populatedProps, initialTab: 'runtime' }),
      ),
    );
    expect(runtimeHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(runtimeHtml.match(/data-slot="adapter-account-card"/gu)).toHaveLength(2);
    expect(runtimeHtml).not.toContain('data-slot="bot-rail-item"');
    expect(runtimeHtml).toContain('role="switch"');
    expect(runtimeHtml).toContain('ob12-qq');
    expect(runtimeHtml).toContain('ob12-wh');
    expect(runtimeHtml).toContain('qq:10001');
    expect(runtimeHtml).toContain('wechat:wx_2');
    expect(runtimeHtml).toContain('/scope/onebot12/ob12-qq');
    expect(runtimeHtml).toContain('OneBot v12 action ping ok');
    expect(runtimeHtml).toContain('11 ms');
    expect(runtimeHtml).toContain('↑ 14 · ↓ 29');
    assertNoNestedButtons(runtimeHtml);
    expect(findDuplicateLeafTexts(runtimeHtml)).toEqual([]);

    const referenceEnHtml = renderToString(
      React.createElement(
        ConsoleUiI18nProvider,
        { locale: 'en' },
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(Onebot12ConsolePage, {
            ...populatedProps,
            initialTab: 'reference',
            localeOverride: 'en',
          }),
        ),
      ),
    );
    expect(referenceEnHtml).toContain('OneBot 12 Client Reference');
    expect(referenceEnHtml).toContain('Config &amp; Directory Drift');
    expect(referenceEnHtml).toContain('Import &amp; Start');
    expect(referenceEnHtml).toContain('legacy-ob12');
    assertNoNestedButtons(referenceEnHtml);
    expect(findDuplicateLeafTexts(referenceEnHtml)).toEqual([]);

    const t = (zh: string) => ONEBOT12_WORKBENCH_DICTIONARY[zh] ?? zh;
    expect(
      validateOnebot12Form(
        {
          id: 'ob12-x',
          platform: '',
          userId: '100',
          connection: 'ws',
          url: 'ws://127.0.0.1:6700',
          path: '/onebot/v12/ws',
          api_url: '',
          access_token: '',
          reconnect_interval: '5000',
          heartbeat_interval: '30000',
          commandPrefix: '',
        },
        { isReplace: false, t },
      ),
    ).toBe('Platform is required.');
    expect(
      validateOnebot12Form(
        {
          id: 'ob12-x',
          platform: 'telegram',
          userId: '100',
          connection: 'ws',
          url: 'ws://127.0.0.1:6700',
          path: '/onebot/v12/ws',
          api_url: '',
          access_token: '••••••',
          reconnect_interval: '5000',
          heartbeat_interval: '30000',
          commandPrefix: '',
        },
        { isReplace: true, t },
      ),
    ).toContain('Cannot submit masked token during replacement');

    const formHtml = renderToString(
      React.createElement(Onebot12AccountForm, {
        editor: {
          mode: 'edit',
          instanceId: 'ob12-1',
          originalId: 'ob12-qq',
          originalPlatform: 'qq',
          originalUserId: '10001',
          generation: 2,
          revision: 4,
          hadToken: true,
          initialValues: {
            id: 'ob12-replaced',
            platform: 'telegram',
            userId: '999',
            connection: 'webhook',
            url: 'ws://127.0.0.1:6700',
            path: '/onebot/v12/webhook',
            api_url: 'http://127.0.0.1:5700',
            access_token: '••••••',
            reconnect_interval: '5000',
            heartbeat_interval: '30000',
            commandPrefix: '/',
          },
        },
        busy: false,
        initialValidationError: t('替换账号身份时不能提交遮蔽令牌，请重新填写或清空 Access Token'),
        t,
        onCancel: () => {},
        onSubmit: async () => {},
      }),
    );
    expect(formHtml).toContain('role="alert"');
    expect(formHtml).toContain('endpoint-replace');
    expect(formHtml).toContain('http://127.0.0.1:8086/onebot/v12/webhook');
    assertNoNestedButtons(formHtml);
    expect(Onebot12AccountDialog).toBeTypeOf('function');
  });

  it('marks access_token as secret in onebot12ConsoleSpec', () => {
    const tokenField = onebot12ConsoleSpec.fields.find((f) => f.key === 'access_token');
    expect(tokenField?.secret).toBe(true);
  });
});

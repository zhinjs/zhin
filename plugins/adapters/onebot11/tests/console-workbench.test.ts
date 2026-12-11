import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import type { AdapterConsoleResources } from 'zhin.js/adapter';
import definition from '../adapters/onebot11/index.js';
import Onebot11ConsolePage, { meta } from '../pages/index/index.js';
import {
  WorkbenchRpcError,
  callConsoleRpc,
  callPluginRpc,
  generateSecureToken,
  previewCallbackUrl,
} from '../pages/index/rpc.js';
import { createOnebot11ConsoleRpc } from '../src/console.js';
import { onebot11ConsoleSpec } from '../src/console-spec.js';
import { runtimeCommandFixture } from '../../napcat/tests/runtime-command-fixture.js';

(globalThis as { React?: typeof React }).React = React;

function findDuplicateLeafTexts(html: string): string[] {
  const withoutPreCode = html
    .replace(/<pre\b[\s\S]*?<\/pre>/giu, '')
    .replace(/<code\b[\s\S]*?<\/code>/giu, '');
  const matches = withoutPreCode.match(/>([^<>]{16,})</gu) ?? [];
  const counts = new Map<string, number>();
  for (const m of matches) {
    const text = m.slice(1, -1).replace(/\s+/gu, ' ').trim();
    if (text.length < 16) continue;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n > 1).map(([t]) => t);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OneBot 11 Console Workbench', () => {
  it('satisfies metadata contract and client-only isolation rules', () => {
    expect(meta.requiredPermissions).toEqual(['onebot11:read']);
    expect((meta as { section?: unknown }).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(meta.title.toLowerCase());
    expect(meta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(
      (meta.titleI18n?.en ?? meta.title).toLowerCase(),
    );

    const pagesDir = path.resolve(process.cwd(), 'plugins/adapters/onebot11/pages/index');
    const files = fs.readdirSync(pagesDir);
    expect(files).not.toContain('index.ts');
    for (const file of files) {
      const content = fs.readFileSync(path.join(pagesDir, file), 'utf8');
      expect(content).not.toMatch(/\bMath\.random\b/u);
      expect(content).not.toMatch(/from\s+['"]node:/u);
      expect(content).not.toContain('AdapterConsolePage');
    }

    const rpcSource = fs.readFileSync(path.join(pagesDir, 'rpc.ts'), 'utf8');
    expect(rpcSource).toContain('apiFetch');
    expect(rpcSource).toContain('handleUnauthorized');
    expect(rpcSource).toContain('resolvePluginId');
    expect(rpcSource).toContain('res.text()');
    expect(rpcSource).toContain('JSON.parse');
  });

  it('generates CSPRNG tokens via crypto.getRandomValues and parses RPC responses safely', async () => {
    const token = generateSecureToken(24);
    expect(token).toMatch(/^[0-9a-f]{48}$/u);
    expect(previewCallbackUrl('/onebot/v11/ws')).toBe('ws://127.0.0.1:8086/onebot/v11/ws');

    vi.stubGlobal('crypto', {});
    expect(() => generateSecureToken()).toThrow(/crypto\.getRandomValues/u);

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

  it('renders cleanly via renderToString with empty {}, null, no props, and populated state without duplicate text', () => {
    const bareHtml = renderToString(React.createElement(Onebot11ConsolePage));
    expect(bareHtml).toContain('zhin-onebot11-wb');
    expect(bareHtml).toContain('console-stat-card');
    expect(findDuplicateLeafTexts(bareHtml)).toEqual([]);

    const emptyHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot11ConsolePage, {
          initialStatus: {},
          initialEndpoints: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('zhin-onebot11-wb');
    expect(findDuplicateLeafTexts(emptyHtml)).toEqual([]);

    const nullHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot11ConsolePage, {
          initialStatus: null,
          initialEndpoints: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('zhin-onebot11-wb');

    const populatedHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(Onebot11ConsolePage, {
          initialStatus: {
            canRemove: true,
            runtime: {
              adapterId: 'onebot11:default',
              generation: 1,
              revision: 2,
              needsMigration: false,
              canManage: true,
              canMigrate: false,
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
              { id: 'llonebot', instanceId: 'ob11-1', values: { connection: 'ws', url: 'ws://127.0.0.1:3001', access_token: '••••••' } },
              { id: 'lagrange', instanceId: 'ob11-2', values: { connection: 'wss', path: '/onebot/v11/ws' } },
            ],
          },
          initialEndpoints: {
            endpoints: [
              { endpoint: { id: 'root:onebot11:llonebot', adapter: 'onebot11' }, name: 'llonebot', adapter: 'onebot11', connected: true, status: 'online' },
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
        }),
      ),
    );
    expect(populatedHtml).toContain('/scope/onebot11/llonebot');
    expect(populatedHtml).toContain('/scope/onebot11/lagrange');
    expect(findDuplicateLeafTexts(populatedHtml)).toEqual([]);
  });
});

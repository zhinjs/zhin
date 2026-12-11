import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/console-ui';
import { rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import type { AdapterConsoleResources } from 'zhin.js/adapter';
import definition from '../adapters/napcat/index.js';
import NapcatConsolePage, { meta } from '../pages/index/index.js';
import {
  WorkbenchRpcError,
  callConsoleRpc,
  callPluginRpc,
  generateSecureToken,
  previewCallbackUrl,
} from '../pages/index/rpc.js';
import { createNapcatConsoleRpc } from '../src/console.js';
import { napcatConsoleSpec } from '../src/console-spec.js';
import { runtimeCommandFixture } from './runtime-command-fixture.js';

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

describe('NapCat Console Workbench', () => {
  it('satisfies metadata contract and client-only isolation rules', () => {
    expect(meta.requiredPermissions).toEqual(['napcat:read']);
    expect((meta as { section?: unknown }).section).toBeUndefined();
    expect(meta.keywords?.['zh-CN']?.length).toBeGreaterThan(0);
    expect(meta.keywords?.en?.length).toBeGreaterThan(0);
    expect(meta.keywords?.['zh-CN']?.map((k) => k.toLowerCase())).not.toContain(meta.title.toLowerCase());
    expect(meta.keywords?.en?.map((k) => k.toLowerCase())).not.toContain(
      (meta.titleI18n?.en ?? meta.title).toLowerCase(),
    );

    const pagesDir = path.resolve(process.cwd(), 'plugins/adapters/napcat/pages/index');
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
    expect(previewCallbackUrl('/napcat/ws', 'ws')).toBe('ws://127.0.0.1:8086/napcat/ws');
    expect(previewCallbackUrl('/napcat/event', 'http')).toBe('http://127.0.0.1:8086/napcat/event');

    vi.stubGlobal('crypto', {});
    expect(() => generateSecureToken()).toThrow(/crypto\.getRandomValues/u);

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

    // CAS mismatch rejected cleanly.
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

    // Replace rejects masked token cleanly, accepts explicit new token.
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

  it('renders cleanly via renderToString with empty {}, null, no props, and populated state without duplicate text', () => {
    const bareHtml = renderToString(React.createElement(NapcatConsolePage));
    expect(bareHtml).toContain('zhin-napcat-wb');
    expect(bareHtml).toContain('console-stat-card');
    expect(findDuplicateLeafTexts(bareHtml)).toEqual([]);

    const emptyHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(NapcatConsolePage, {
          initialStatus: {},
          initialEndpoints: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('zhin-napcat-wb');
    expect(findDuplicateLeafTexts(emptyHtml)).toEqual([]);

    const nullHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(NapcatConsolePage, {
          initialStatus: null,
          initialEndpoints: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('zhin-napcat-wb');

    const populatedHtml = renderToString(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(NapcatConsolePage, {
          initialStatus: {
            canRemove: true,
            runtime: {
              adapterId: 'napcat:default',
              generation: 2,
              revision: 5,
              needsMigration: false,
              canManage: true,
              canMigrate: false,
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
              { id: 'qq-bot-1', instanceId: 'inst-1', values: { connection: 'wss', path: '/napcat/ws', access_token: '••••••' } },
              { id: 'qq-bot-2', instanceId: 'inst-2', values: { connection: 'http', http_url: 'http://127.0.0.1:3000', post_path: '/napcat/event' } },
            ],
          },
          initialEndpoints: {
            endpoints: [
              { endpoint: { id: 'root:napcat:qq-bot-1', adapter: 'napcat' }, name: 'qq-bot-1', adapter: 'napcat', connected: true, status: 'online' },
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
        }),
      ),
    );
    expect(populatedHtml).toContain('/scope/napcat/qq-bot-1');
    expect(populatedHtml).toContain('/scope/napcat/qq-bot-2');
    expect(populatedHtml).toContain('legacy-yaml');
    expect(findDuplicateLeafTexts(populatedHtml)).toEqual([]);
  });
});

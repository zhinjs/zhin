import { afterEach, describe, expect, it } from 'vitest';
import { createConsoleEventHub } from '@zhin.js/host-http';
import { createHttpHost } from '@zhin.js/host-http/node';
import { SnapshotStore, rootPluginId, type SnapshotState } from '@zhin.js/plugin-runtime';
import type { ConsoleRuntime } from '@zhin.js/pagemanager/plugin-runtime';
import { registerConsoleRpcRoute } from '../../../src/instance/console/rpc-route.js';
import { installTestConsoleUsers, testUser } from '../utils/console-users.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

describe('Console RPC route: error replies keep their stable code (#1250 workroom-catalog-raw-error)', () => {
  it('passes the dispatcher code through to the HTTP body', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    installTestConsoleUsers(http, { owner: testUser('owner', { kind: 'global' }, 'owner') });
    const root = rootPluginId();
    const state: SnapshotState = {
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'app', packageRoot: '/app', children: [] }]]),
      config: new Map(), capabilities: new Map(), projections: new Map(), resources: new Map(),
    };
    const snapshots = new SnapshotStore(state);
    cleanups.push(() => snapshots.close());
    registerConsoleRpcRoute({
      http, base: '/api', projectRoot: '/nonexistent-rpc-code-project',
      consoleRuntime: { runView: async () => ({ pages: [] }) } as unknown as ConsoleRuntime,
      hub: createConsoleEventHub(),
      im: { endpoints: { list: () => [] } } as never,
      listEndpoints: async () => [],
      snapshots,
      configuration: { readSource: async () => ({}), readLiteralSecrets: async () => [] } as never,
    } as Parameters<typeof registerConsoleRpcRoute>[0]);
    const base = `http://127.0.0.1:${(await http.listen()).port}`;
    cleanups.push(() => http.close());
    const response = await fetch(`${base}/api/console/request`, {
      method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'workrooms:get', requestId: 1 }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ success: false, code: 'workroom_catalog_unavailable' });
  });
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SQLiteDialect } from '@zhin.js/database';
import { createConsoleEventHub } from '@zhin.js/http';
import { createHttpHost } from '@zhin.js/http/node';
import { SnapshotStore, rootPluginId, type SnapshotState } from '@zhin.js/kernel';
import type { ConsoleRuntime } from '@zhin.js/pagemanager/plugin-runtime';
import { registerConsoleRpcRoute } from '../../../src/instance/console/rpc-route.js';
import { installTestConsoleUsers, testUser } from '../utils/console-users.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

let dialect: SQLiteDialect;
let other: DatabaseSync;
beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zhin-rpc-busy-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const filename = join(dir, 'data.sqlite');
  dialect = new SQLiteDialect({ filename, busyRetryMs: 20 });
  await dialect.connect();
  cleanups.push(() => dialect.disconnect());
  await dialect.query('CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)');
  other = new DatabaseSync(filename);
  cleanups.push(() => other.close());
});

/** The route over the locked database; `extra` adds route options. */
async function start(extra: Record<string, unknown> = {}) {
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
  const insert = async (_table: string, row: Record<string, unknown>) => {
    await dialect.query('INSERT INTO notes (id, text) VALUES (?, ?)', [row.id, row.text]);
  };
  registerConsoleRpcRoute({
    http, base: '/api', projectRoot: '/nonexistent-rpc-busy-project',
    consoleRuntime: { runView: async () => ({ pages: [] }) } as unknown as ConsoleRuntime,
    hub: createConsoleEventHub(),
    im: { endpoints: { list: () => [] } } as never,
    listEndpoints: async () => [],
    snapshots,
    configuration: { readSource: async () => ({}), readLiteralSecrets: async () => [] } as never,
    databaseHost: { console: { insert } } as never,
    ...extra,
  } as Parameters<typeof registerConsoleRpcRoute>[0]);
  const base = `http://127.0.0.1:${(await http.listen()).port}`;
  cleanups.push(() => http.close());
  return (body: Record<string, unknown>) => fetch(`${base}/api/console/request`, {
    method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const insertNote = { type: 'db:insert', requestId: 7, table: 'notes', row: { id: 1, text: 'a' } };

describe('Console RPC route: a SQLite database locked by another process', () => {
  it('answers 503 database_busy with Retry-After, and the write works once the lock is gone', async () => {
    const request = await start();
    other.exec('BEGIN IMMEDIATE');
    const busy = await request(insertNote);
    expect(busy.status).toBe(503);
    expect(busy.headers.get('retry-after')).toBe('2');
    expect(await busy.json()).toEqual({ success: false, code: 'database_busy', error: '数据库正忙，请稍后重试', requestId: 7 });
    other.exec('COMMIT');
    expect((await request(insertNote)).status).toBe(200);
  });

  it('keeps other database errors as they were', async () => {
    const request = await start();
    expect((await request(insertNote)).status).toBe(200);
    const duplicate = await request(insertNote);
    expect(duplicate.status).toBe(400);
    const body = await duplicate.json() as { code?: string; error: string };
    expect(body.code).toBeUndefined();
    expect(body.error).toMatch(/Failed to insert: .*UNIQUE/u);
  });

  it('answers the same from a dispatcher with its own error replies (chat roles)', async () => {
    const grant = async () => { await dialect.query("INSERT INTO notes (text) VALUES ('x')"); };
    const roles = { store: { persistent: true, settled: async () => undefined, get: () => undefined, grant } };
    const request = await start({ featureStores: { roles } });
    other.exec('BEGIN IMMEDIATE');
    const busy = await request({ type: 'chat-roles.grant', requestId: 8, data: { level: 'global', adapter: 'qq', userId: 'u1', role: 'trusted' } });
    other.exec('COMMIT');
    expect(busy.status).toBe(503);
    expect(await busy.json()).toMatchObject({ code: 'database_busy', requestId: 8 });
  });
});

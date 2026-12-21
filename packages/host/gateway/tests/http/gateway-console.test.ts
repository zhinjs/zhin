import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEPENDENCY_TRANSACTION_BUSY_MESSAGE, DEPENDENCY_TRANSACTION_LOCK_FILE, jsonResponse, type ConsoleAuditEntry, type WsConnection } from '@zhin.js/http';
import {
  EMPTY_ROUTE_TABLE,
  type BridgeRouteTable,
  type InstanceRequestContext,
  type InstanceWsOpenInfo,
} from '@zhin.js/http/bridge';
import type { ConsolePluginPermissionInfo, GatewayPackageEvent } from '@zhin.js/console';
import { startGateway, type GatewayInstanceTransport, type RunningGateway } from '../../src/http/start-gateway.js';
import { GatewayHttpServer } from '../../src/http/gateway-http-server.js';
import { registerGatewayEventRoutes } from '../../src/http/gateway-events.js';
import { ProjectDatabase } from '../../src/database/project-database.js';
import { ConsoleIamService, IAM_SESSION_REQUIRED_MESSAGE } from '../../src/iam/service.js';
import { defineConsoleIamTables } from '../../src/iam/tables.js';

const fixture = fileURLToPath(new URL('../supervisor/fixtures/fake-instance.mjs', import.meta.url));
const PASSWORD = 'correct-horse-battery';
const gateways: RunningGateway[] = [];
const servers: GatewayHttpServer[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Bridge stand-in: offline unless `ready`; records forwarded requests, revocations and catalog. */
class FakeInstance implements GatewayInstanceTransport {
  ready = false;
  table: BridgeRouteTable = { revision: 1, apiBase: '/api', http: [{ method: 'ALL', pattern: '/*' }], ws: [] };
  readonly requests: Array<{ path: string; context: InstanceRequestContext; body: string }> = [];
  readonly revoked: Array<{ principalId: string; reason?: string }> = [];
  catalog: readonly ConsolePluginPermissionInfo[] = [];
  readonly #audit = new Set<(entry: ConsoleAuditEntry) => void>();
  readonly #routes = new Set<(table: BridgeRouteTable) => void>();

  routes(): BridgeRouteTable { return this.ready ? this.table : EMPTY_ROUTE_TABLE; }
  onRoutes(listener: (table: BridgeRouteTable) => void): () => void {
    this.#routes.add(listener);
    return () => { this.#routes.delete(listener); };
  }
  setReady(ready: boolean): void {
    this.ready = ready;
    for (const listener of [...this.#routes]) listener(this.routes());
  }
  async fetch(request: Request, context: InstanceRequestContext = {}): Promise<Response> {
    const path = new URL(request.url).pathname;
    this.requests.push({ path, context, body: request.body ? await request.text() : '' });
    return jsonResponse(200, { from: 'instance', path, principal: context.principal ?? null });
  }
  async openWebSocket(_info: InstanceWsOpenInfo, _peer: WsConnection): Promise<boolean> { return false; }
  pluginPermissions(): readonly ConsolePluginPermissionInfo[] { return this.catalog; }
  revokePrincipal(principalId: string, reason?: string): void { this.revoked.push({ principalId, ...(reason ? { reason } : {}) }); }
  onAudit(listener: (entry: ConsoleAuditEntry) => void): () => void {
    this.#audit.add(listener);
    return () => { this.#audit.delete(listener); };
  }
  emitAudit(entry: ConsoleAuditEntry): void { for (const listener of [...this.#audit]) listener(entry); }
}

async function gatewayOnly(options: { root?: string; token?: string; config?: string; marker?: boolean; database?: Record<string, unknown> } = {}) {
  const root = options.root ?? await mkdtemp(join(tmpdir(), 'zhin-gateway-console-'));
  if (!options.root) dirs.push(root);
  await writeFile(join(root, 'zhin.config.yml'), options.config ?? 'configVersion: 2\nplugins: {}\n');
  if (options.marker) {
    await mkdir(join(root, '.zhin'), { recursive: true });
    await writeFile(join(root, '.zhin', 'console-iam.initialized'), '1\n');
  }
  const instance = new FakeInstance();
  const gateway = await startGateway({
    projectRoot: root,
    http: { host: '127.0.0.1', port: 0, ...(options.token ? { token: options.token } : {}) },
    supervisor: { spawn: { command: process.execPath, args: [fixture], cwd: root } },
    transport: () => instance,
    // No instance process at all: the Console must work on the gateway alone.
    startInstance: false,
    packages: false,
    ...(options.database ? { console: { database: options.database as never, retryMs: 60_000 }, databaseWaitMs: 2_000 } : {}),
  });
  gateways.push(gateway);
  const origin = gateway.http.address!.origin;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as Record<string, any> };
  };
  const rpc = (type: string, data: Record<string, unknown>, token?: string) => call('POST', '/console/request', { type, data, requestId: 'r1' }, token);
  return { root, instance, gateway, origin, call, rpc };
}

async function signedInOwner(context: Awaited<ReturnType<typeof gatewayOnly>>, token: string): Promise<string> {
  const created = await context.call('POST', '/auth/setup', { username: 'owner', password: PASSWORD }, token);
  expect(created.status).toBe(201);
  return created.body.data.token as string;
}

describe('gateway Console access control without an instance (B1.4)', () => {
  it('initializes the project database, signs in and serves /auth/me while instance routes answer 503', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    // Before setup: bootstrap token only.
    const anonymous = await context.call('GET', '/auth/me');
    expect(anonymous.body.data).toMatchObject({ kind: 'anonymous', setupRequired: true });
    // The Console checks a pasted bootstrap token here (the instance is offline).
    expect((await context.call('GET', '/auth/me', undefined, 'setup-token')).body.data).toMatchObject({ kind: 'bootstrap', open: false, setupRequired: true });
    expect((await context.call('GET', '/auth/me', undefined, 'not-the-token')).body.data).toMatchObject({ kind: 'anonymous' });
    const setup = await context.call('GET', '/auth/setup', undefined, 'setup-token');
    expect(setup.status).toBe(200);
    expect(setup.body.data).toMatchObject({
      setupRequired: true,
      database: { dialect: 'sqlite', source: 'default' },
      onboarding: { version: 1, steps: { owner: 'pending' }, required: true },
    });
    expect((await context.call('GET', '/auth/setup/database', undefined, 'setup-token')).body.data.drivers.length).toBeGreaterThan(0);

    const session = await signedInOwner(context, 'setup-token');
    // The bootstrap token is refused from now on.
    expect((await context.call('GET', '/auth/setup', undefined, 'setup-token')).status).toBe(401);
    expect((await context.call('POST', '/auth/login', { username: 'owner', password: 'wrong-password-123' })).status).toBe(401);
    const login = await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD });
    expect(login.status).toBe(200);
    const me = await context.call('GET', '/auth/me', undefined, login.body.data.token);
    expect(me.body.data).toMatchObject({
      kind: 'user',
      user: { username: 'owner' },
      setupRequired: false,
      onboarding: { steps: { owner: 'done' } },
    });
    expect(me.body.data.permissions).toContain('plugin.manage');
    // API tokens are verified by the gateway too, with the instance offline.
    const issued = await context.call('POST', '/auth/tokens', { name: 'automation', permissions: ['status.view'] }, login.body.data.token);
    expect(issued.status).toBe(201);
    const tokenMe = await context.call('GET', '/auth/me', undefined, issued.body.data.token);
    expect(tokenMe.body.data).toMatchObject({ kind: 'api-token', user: { username: 'owner' }, permissions: ['status.view'] });

    // Gateway RPC works; instance routes do not exist without an instance.
    const users = await context.rpc('iam.users.list', {}, session);
    expect(users.status).toBe(200);
    expect(users.body.data.users.map((user: { username: string }) => user.username)).toEqual(['owner']);
    expect((await context.rpc('gateway.instance.status', {}, session)).body.data).toMatchObject({ instanceId: 'default', state: 'stopped' });
    const forwarded = await context.rpc('system:status', {}, session);
    expect(forwarded.status).toBe(503);
    expect(forwarded.body).toMatchObject({ code: 'instance_unavailable' });
    expect((await context.call('GET', '/system/status', undefined, session)).status).toBe(503);
    // `/auth/*` is never forwarded: unmapped methods / paths are refused by the permission map.
    expect((await context.call('GET', '/auth/login', undefined, session)).status).toBe(403);
    expect(context.instance.requests).toHaveLength(0);

    // The audit log lives in the gateway database.
    const audit = await context.rpc('iam.audit.list', {}, session);
    expect(audit.body.data.entries.map((entry: { action: string }) => entry.action)).toEqual(expect.arrayContaining(['auth.setup', 'auth.login']));
  });

  it('opens an owner-less project as an open Host (no http.token) and refuses http.token after setup', async () => {
    const context = await gatewayOnly();
    context.instance.setReady(true);
    expect((await context.call('GET', '/auth/me')).body.data).toMatchObject({ kind: 'bootstrap', open: true, onboarding: { required: true } });
    // Open Host: authorization passes, yet unknown `/auth/*` paths stay at the gateway.
    expect((await context.call('GET', '/auth/unknown')).status).toBe(404);
    expect(context.instance.requests).toHaveLength(0);
    // An open Host may create the owner; afterwards everything needs an account.
    const created = await context.call('POST', '/auth/setup', { username: 'owner', password: PASSWORD });
    expect(created.status).toBe(201);
    expect((await context.rpc('iam.users.list', {})).status).toBe(401);
  });

  it('waits for the store-marker write that follows setup before close() returns', async () => {
    // The first owner triggers a fire-and-forget store-marker check that opens the project database
    // (`.zhin/data.sqlite`). It used to outlive `close()`, so removing the project right after the
    // close raced the SQLite write (ENOTEMPTY on `.zhin`).
    const context = await gatewayOnly();
    const opened = vi.spyOn(ProjectDatabase.prototype, 'start');
    const stopped = vi.spyOn(ProjectDatabase.prototype, 'stop');
    try {
      expect((await context.call('POST', '/auth/setup', { username: 'owner', password: PASSWORD })).status).toBe(201);
      await context.gateway.close();
      const afterClose = { opened: opened.mock.calls.length, stopped: stopped.mock.calls.length };
      // The marker check opened the project database and closed it again before close() returned.
      expect(afterClose.opened).toBeGreaterThan(0);
      expect(Math.max(...stopped.mock.invocationCallOrder)).toBeGreaterThan(Math.max(...opened.mock.invocationCallOrder));
      // Nothing opens the project database once the gateway is closed.
      await context.gateway.console!.ensureStoreMarker();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect({ opened: opened.mock.calls.length, stopped: stopped.mock.calls.length }).toEqual(afterClose);
    } finally {
      opened.mockRestore();
      stopped.mockRestore();
    }
  });

  it('keeps every IAM write to signed-in sessions: API tokens only read IAM (#1250)', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    // The bootstrap token is stopped by the access gate before these routes, as before (not `session_required`).
    expect(await context.call('POST', '/auth/tokens', { name: 'boot' }, 'setup-token')).toMatchObject({ status: 403, body: { code: 'setup_required' } });
    const session = await signedInOwner(context, 'setup-token');
    // An owner's API token holding every permission (including iam.manage).
    const issued = await context.call('POST', '/auth/tokens', { name: 'automation' }, session);
    expect(issued.status).toBe(201);
    const apiToken = issued.body.data.token as string;
    const tokenId = issued.body.data.record.id as string;
    expect((await context.call('GET', '/auth/me', undefined, apiToken)).body.data).toMatchObject({ kind: 'api-token' });
    expect((await context.call('GET', '/auth/me', undefined, apiToken)).body.data.permissions).toContain('iam.manage');
    const users = (await context.rpc('iam.users.list', {}, session)).body.data.users as Array<{ id: string }>;
    const ownerId = users[0]!.id;
    const viewer = await context.rpc('iam.users.create', { username: 'vera', password: PASSWORD, bindings: [{ role: 'viewer' }] }, session);
    expect(viewer.status).toBe(200);
    const viewerId = viewer.body.data.user.id as string;
    const role = await context.rpc('iam.roles.create', { name: 'auditor', permissions: ['iam.view'] }, session);
    expect(role.status).toBe(200);
    const roleId = role.body.data.role.id as string;

    const refused = {
      status: 403,
      body: { success: false, code: 'session_required', error: IAM_SESSION_REQUIRED_MESSAGE },
    };
    expect(IAM_SESSION_REQUIRED_MESSAGE).toContain('管理用户、角色和绑定');
    // HTTP self-service.
    expect(await context.call('POST', '/auth/tokens', { name: 'successor' }, apiToken)).toMatchObject(refused);
    expect(await context.call('POST', '/auth/tokens/revoke', { id: tokenId }, apiToken)).toMatchObject(refused);
    expect(await context.call('POST', '/auth/password', { currentPassword: PASSWORD, newPassword: 'another-password-1' }, apiToken)).toMatchObject(refused);
    // cubic #1447: the session-only guard runs before the body is parsed, so a malformed body is refused (and audited) too.
    const malformed = await fetch(`${context.origin}/api/auth/password`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` }, body: '{' });
    expect({ status: malformed.status, body: await malformed.json() }).toMatchObject(refused);
    // Every iam.* write RPC, although the token holds iam.manage.
    const writes: Array<[string, Record<string, unknown>]> = [
      ['iam.users.create', { username: 'mallory', password: PASSWORD, bindings: [{ role: 'owner' }] }],
      ['iam.users.update', { id: viewerId, displayName: 'Renamed' }],
      ['iam.users.disable', { id: ownerId }],
      ['iam.users.disable', { id: viewerId, disabled: false }],
      ['iam.users.delete', { id: viewerId }],
      ['iam.users.reset-password', { id: ownerId, password: 'another-password-1' }],
      ['iam.bindings.set', { userId: viewerId, bindings: [{ role: 'owner' }] }],
      ['iam.roles.create', { name: 'escalate', permissions: ['iam.manage'] }],
      ['iam.roles.update', { id: roleId, permissions: ['iam.manage'] }],
      ['iam.roles.delete', { id: roleId }],
      ['iam.tokens.create', { name: 'successor' }],
      ['iam.tokens.create', { name: 'successor', userId: ownerId }],
      ['iam.tokens.revoke', { id: tokenId }],
    ];
    for (const [type, data] of writes) {
      expect(await context.rpc(type, data, apiToken), type).toMatchObject(refused);
    }
    // Every iam.* read RPC stays open to the token.
    for (const type of ['iam.users.list', 'iam.roles.list', 'iam.tokens.list', 'iam.audit.list']) {
      const read = await context.rpc(type, {}, apiToken);
      expect(read.status, type).toBe(200);
      expect(read.body.success, type).toBe(true);
    }
    const listed = await context.call('GET', '/auth/tokens', undefined, apiToken);
    expect(listed.status).toBe(200);
    // Nothing was issued, revoked, created or changed.
    expect(listed.body.data.tokens.map((token: { id: string }) => token.id)).toEqual([tokenId]);
    const after = (await context.rpc('iam.users.list', {}, session)).body.data.users as Array<{ id: string; username: string; disabled?: boolean; displayName?: string | null }>;
    expect(after.map(user => user.username).sort()).toEqual(['owner', 'vera']);
    expect(after.find(user => user.id === ownerId)?.disabled).toBeFalsy();
    expect(after.find(user => user.id === viewerId)?.displayName).not.toBe('Renamed');
    const roles = (await context.rpc('iam.roles.list', {}, session)).body.data.roles as Array<{ name: string; permissions: string[] }>;
    expect(roles.map(entry => entry.name)).not.toContain('escalate');
    expect(roles.find(entry => entry.name === 'auditor')?.permissions).toEqual(['iam.view']);
    // The old password still signs in.
    expect((await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD })).status).toBe(200);

    // A signed-in session does all of it.
    expect((await context.rpc('iam.users.update', { id: viewerId, displayName: 'Vera' }, session)).status).toBe(200);
    expect((await context.rpc('iam.bindings.set', { userId: viewerId, bindings: [{ role: 'operator' }] }, session)).status).toBe(200);
    expect((await context.rpc('iam.users.disable', { id: viewerId }, session)).status).toBe(200);
    expect((await context.rpc('iam.users.disable', { id: viewerId, disabled: false }, session)).status).toBe(200);
    expect((await context.rpc('iam.roles.update', { id: roleId, permissions: ['iam.view', 'plugin.manage'] }, session)).status).toBe(200);
    expect((await context.rpc('iam.roles.delete', { id: roleId }, session)).status).toBe(200);
    expect((await context.rpc('iam.users.delete', { id: viewerId }, session)).status).toBe(200);
    const viaRpc = await context.rpc('iam.tokens.create', { name: 'rpc-issued' }, session);
    expect(viaRpc.status).toBe(200);
    expect((await context.rpc('iam.tokens.revoke', { id: viaRpc.body.data.record.id }, session)).status).toBe(200);
    expect((await context.call('POST', '/auth/tokens/revoke', { id: tokenId }, session)).status).toBe(200);
    expect((await context.call('GET', '/auth/me', undefined, apiToken)).body.data.kind).toBe('anonymous');
    expect((await context.rpc('iam.users.reset-password', { id: ownerId, password: 'another-password-1' }, session)).status).toBe(200);
    const login = await context.call('POST', '/auth/login', { username: 'owner', password: 'another-password-1' });
    expect(login.status).toBe(200);
    const changed = await context.call('POST', '/auth/password', { currentPassword: 'another-password-1', newPassword: 'third-password-12' }, login.body.data.token);
    expect(changed.status).toBe(200);

    // Every refusal is audited as denied under the token's actor, so probing with a leaked token shows up.
    type AuditEntry = { actor: string; action: string; outcome: string; detail?: Record<string, unknown> };
    const reader = (await context.call('POST', '/auth/login', { username: 'owner', password: 'third-password-12' })).body.data.token as string;
    const entries = (await context.rpc('iam.audit.list', { limit: 200 }, reader)).body.data.entries as AuditEntry[];
    const deniedToToken = entries.filter(entry => entry.actor === `api-token:${tokenId}` && entry.outcome === 'denied');
    const expectedActions = [
      'auth.tokens.create', 'auth.tokens.revoke', 'auth.password', 'auth.password',
      ...writes.map(([type]) => `rpc:${type}`),
    ];
    expect(deniedToToken.map(entry => entry.action).sort()).toEqual([...expectedActions].sort());
    for (const entry of deniedToToken) expect(entry.detail, entry.action).toMatchObject({ reason: 'session_required' });
    // No refused write is logged as an error, and the session's own writes produce no denial.
    expect(entries.filter(entry => entry.actor === `api-token:${tokenId}` && entry.outcome === 'error')).toEqual([]);
    expect(entries.filter(entry => entry.actor.startsWith('user:') && entry.outcome === 'denied')).toEqual([]);
  });

  it('keeps the 403 session_required when the audit write of the refusal fails (#1250)', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const session = await signedInOwner(context, 'setup-token');
    const apiToken = (await context.call('POST', '/auth/tokens', { name: 'automation' }, session)).body.data.token as string;
    const audit = vi.spyOn(ConsoleIamService.prototype, 'audit').mockImplementation(() => { throw new Error('database is locked'); });
    try {
      expect(await context.call('POST', '/auth/tokens', { name: 'successor' }, apiToken)).toMatchObject({ status: 403, body: { code: 'session_required' } });
      expect(await context.call('POST', '/auth/password', { currentPassword: PASSWORD, newPassword: 'another-password-1' }, apiToken)).toMatchObject({ status: 403, body: { code: 'session_required' } });
      expect(await context.rpc('iam.users.create', { username: 'mallory', password: PASSWORD, bindings: [{ role: 'owner' }] }, apiToken))
        .toMatchObject({ status: 403, body: { code: 'session_required' } });
      expect(audit).toHaveBeenCalled();
    } finally {
      audit.mockRestore();
    }
  });

  it('stops an iam.manage API token from minting itself a way back in through a new owner, or locking the owner out (#1250)', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const session = await signedInOwner(context, 'setup-token');
    const apiToken = (await context.call('POST', '/auth/tokens', { name: 'automation' }, session)).body.data.token as string;
    const ownerId = ((await context.rpc('iam.users.list', {}, session)).body.data.users as Array<{ id: string }>)[0]!.id;

    // Step 1 of the chain: create an owner-bound user the token's holder knows the password of.
    expect(await context.rpc('iam.users.create', { username: 'mallory', password: PASSWORD, bindings: [{ role: 'owner' }] }, apiToken))
      .toMatchObject({ status: 403, body: { code: 'session_required' } });
    // So there is no such user to sign in as, and no session to issue new tokens with.
    expect((await context.call('POST', '/auth/login', { username: 'mallory', password: PASSWORD })).status).toBe(401);
    expect((await context.rpc('iam.users.list', {}, session)).body.data.users).toHaveLength(1);
    expect((await context.call('GET', '/auth/tokens', undefined, session)).body.data.tokens).toHaveLength(1);
    // Nor can it disable the real owner.
    expect(await context.rpc('iam.users.disable', { id: ownerId }, apiToken))
      .toMatchObject({ status: 403, body: { code: 'session_required' } });
    expect((await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD })).status).toBe(200);
    expect((await context.call('GET', '/auth/me', undefined, session)).body.data.kind).toBe('user');
  });

  it('ADR 0060 §2.4: a user deleted while the instance is down is reported once it is ready again', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const session = await signedInOwner(context, 'setup-token');
    const created = await context.rpc('iam.users.create', { username: 'gone', password: PASSWORD, bindings: [{ role: 'viewer' }] }, session);
    const userId = created.body.data.user.id as string;
    const changed = await context.rpc('iam.users.update', { id: userId, displayName: 'Gone' }, session);
    expect(changed.status).toBe(200);
    // Instance offline: the send is dropped by the bridge, so the gateway keeps the link-ending reasons.
    expect((await context.rpc('iam.users.delete', { id: userId }, session)).status).toBe(200);
    expect(context.instance.revoked).toEqual([{ principalId: userId, reason: 'deleted' }]);
    context.instance.setReady(true);
    expect(context.instance.revoked).toEqual([{ principalId: userId, reason: 'deleted' }, { principalId: userId, reason: 'deleted' }]);
    // Delivered once: later route tables (hot reload) do not repeat it.
    context.instance.setReady(true);
    expect(context.instance.revoked).toHaveLength(2);
  });

  it('forwards the locally authenticated principal and reports revocations, instance audit and the plugin catalog', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const session = await signedInOwner(context, 'setup-token');
    context.instance.catalog = [{ id: 'ambient:read', level: 'read', declared: true, owners: ['root/ambient'] }];
    context.instance.setReady(true);

    const forwarded = await context.rpc('system:status', { a: 1 }, session);
    expect(forwarded.status).toBe(200);
    expect(forwarded.body).toMatchObject({ from: 'instance', principal: { kind: 'user', username: 'owner', roles: ['owner'] } });
    expect(JSON.parse(context.instance.requests[0]!.body)).toMatchObject({ type: 'system:status', data: { a: 1 } });
    // iam.* never reaches the instance.
    const roles = await context.rpc('iam.roles.list', {}, session);
    expect(roles.body.data.pluginPermissions).toEqual([expect.objectContaining({ permission: 'ambient:read', level: 'read' })]);
    expect(context.instance.requests.map((request) => request.path)).toEqual(['/api/console/request']);

    // A user, then disabled: the instance is told to drop the user's live connections.
    const created = await context.rpc('iam.users.create', { username: 'viewer', password: PASSWORD, bindings: [{ role: 'viewer' }] }, session);
    expect(created.status).toBe(200);
    const viewerId = created.body.data.user.id as string;
    const viewer = (await context.call('POST', '/auth/login', { username: 'viewer', password: PASSWORD })).body.data.token as string;
    expect((await context.rpc('iam.users.delete', { id: 'nobody' }, viewer)).status).toBe(403);
    expect((await context.rpc('iam.users.disable', { id: viewerId }, session)).status).toBe(200);
    expect(context.instance.revoked).toEqual([{ principalId: viewerId, reason: 'disabled' }]);
    expect((await context.call('GET', '/auth/me', undefined, viewer)).body.data.kind).toBe('anonymous');

    // Audit written by the instance lands in the gateway's log.
    context.instance.emitAudit({ actor: 'user:x', action: 'rpc:config:patch', outcome: 'denied' });
    const audit = await context.rpc('iam.audit.list', { action: 'rpc:config:patch' }, session);
    expect(audit.body.data.entries).toEqual([expect.objectContaining({ actor: 'user:x', outcome: 'denied' })]);
    const denied = await context.rpc('iam.audit.list', { action: 'rpc:iam.users.delete' }, session);
    expect(denied.body.data.entries).toEqual([expect.objectContaining({ actor: `user:${viewerId}`, outcome: 'denied' })]);
  });

  it('fails closed when the database cannot be opened after setup was completed', async () => {
    // A directory where the SQLite file should be: the open fails.
    const context = await gatewayOnly({ marker: true, database: { dialect: 'sqlite', filename: tmpdir() } });
    expect((await context.call('GET', '/auth/me')).body.data).toMatchObject({ kind: 'anonymous', setupRequired: false });
    expect((await context.rpc('gateway.instance.status', {})).status).toBe(401);
    expect((await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD })).status).toBe(503);
  });

  it('keeps access control closed — bootstrap token included — while the old tables cannot be imported (ADR 0059 §3)', async () => {
    // No setup marker and an empty gateway.db: still not "no owner yet" while the project database is unreachable.
    const context = await gatewayOnly({ token: 'setup-token', database: { dialect: 'sqlite', filename: tmpdir() } });
    const me = await context.call('GET', '/auth/me', undefined, 'setup-token');
    expect(me.body.data).toMatchObject({ kind: 'anonymous', setupRequired: false, unavailableCode: 'migration_pending', unavailable: expect.stringContaining('zhin doctor') });
    // Anonymous callers never see paths or driver messages (they go to the logs and `zhin doctor`).
    expect(JSON.stringify(me.body)).not.toContain(tmpdir());
    expect(JSON.stringify(me.body)).not.toMatch(/SQLite|unable to open/u);
    // The bootstrap token is refused outright (the Host counts as initialized while closed)…
    expect((await context.call('GET', '/auth/setup', undefined, 'setup-token')).status).toBe(401);
    expect((await context.call('POST', '/auth/setup', { username: 'owner', password: PASSWORD }, 'setup-token')).status).toBe(401);
    // …and the public /auth routes but /auth/me answer 503 with the reason.
    const login = await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD });
    expect(login.status).toBe(503);
    expect(login.body).toMatchObject({ code: 'iam_unavailable', reason: 'migration_pending', error: expect.stringContaining('zhin doctor') });
    expect(JSON.stringify(login.body)).not.toContain(tmpdir());
    // The local owner gets the detail over the control socket.
    const status = await context.gateway.console!.localAdmin.handle('gateway.console.migration.status', {});
    expect(status).toMatchObject({ ok: true, data: { pendingCode: 'migration_pending', pending: expect.stringContaining('无法连接项目数据库') } });
    expect((await context.rpc('gateway.instance.status', {}, 'setup-token')).status).toBe(401);
  });

  it('imports the accounts an earlier version kept in the project database, then signs in with them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-gateway-legacy-'));
    dirs.push(root);
    const filename = join(root, '.zhin', 'data.sqlite');
    const legacy = new ProjectDatabase({ dialect: 'sqlite', filename });
    defineConsoleIamTables(legacy);
    await legacy.start();
    const old = new ConsoleIamService({ database: legacy, projectRoot: root });
    await old.start({ timers: false });
    await old.createOwner({ username: 'owner', password: PASSWORD });
    const session = await old.login('owner', PASSWORD);
    old.stop();
    await legacy.stop();
    const context = await gatewayOnly({ root, token: 'setup-token' });
    expect((await context.call('GET', '/auth/me', undefined, session.token)).body.data).toMatchObject({ kind: 'user', user: { username: 'owner' } });
    expect((await context.call('POST', '/auth/login', { username: 'owner', password: PASSWORD })).status).toBe(200);
    // The bootstrap token stays closed: the imported owner exists.
    expect((await context.call('GET', '/auth/setup', undefined, 'setup-token')).status).toBe(401);
    const check = new ProjectDatabase({ dialect: 'sqlite', filename });
    await check.start();
    expect(await check.tableExists(['console_users', 'console_sessions'])).toEqual([]);
    await check.stop();
    expect(await context.gateway.console!.database()!.getMeta('legacy_import')).toMatchObject({ status: 'done' });
  });

  it('answers onboarding.update with the step permissions of ADR 0053 §2', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const session = await signedInOwner(context, 'setup-token');
    // The Console sends `{ type, step, status }` at the top level.
    const skipped = await context.call('POST', '/console/request', { type: 'onboarding.update', step: 'ai', status: 'skipped', requestId: 1 }, session);
    expect(skipped.status).toBe(200);
    expect(skipped.body).toMatchObject({ success: true, requestId: 1, data: { steps: { ai: 'skipped', owner: 'done' } } });
    expect((await context.rpc('onboarding.update', { step: 'adapters', status: 'done' }, session)).body.data.steps.adapters).toBe('done');
    expect((await context.rpc('onboarding.update', { step: 'owner', status: 'done' }, session)).status).toBe(400);
    expect((await context.rpc('onboarding.update', { step: 'ai', status: 'later' }, session)).status).toBe(400);
    const finished = await context.rpc('onboarding.update', { step: 'finish' }, session);
    expect(finished.body.data).toMatchObject({ required: false, completedAt: expect.any(String) });

    // plugin.manage alone may not configure AI or adapters.
    await context.rpc('iam.roles.create', { name: 'installer', permissions: ['plugin.manage'] }, session);
    await context.rpc('iam.users.create', { username: 'installer', password: PASSWORD, bindings: [{ role: 'installer' }] }, session);
    const installer = (await context.call('POST', '/auth/login', { username: 'installer', password: PASSWORD })).body.data.token as string;
    expect((await context.call('GET', '/auth/me', undefined, installer)).body.data.onboarding).toMatchObject({ required: false });
    const ai = await context.rpc('onboarding.update', { step: 'ai', status: 'done' }, installer);
    expect(ai.status).toBe(403);
    expect(ai.body.error).toContain('agent.configure');
    expect((await context.rpc('onboarding.update', { step: 'adapters', status: 'done' }, installer)).body.error).toContain('endpoint.manage');
    // Without plugin.manage the RPC is refused by the permission map.
    await context.rpc('iam.users.create', { username: 'watcher', password: PASSWORD, bindings: [{ role: 'viewer' }] }, session);
    const watcher = (await context.call('POST', '/auth/login', { username: 'watcher', password: PASSWORD })).body.data.token as string;
    expect((await context.rpc('onboarding.update', { step: 'finish' }, watcher)).status).toBe(403);
    expect((await context.call('GET', '/auth/me', undefined, watcher)).body.data.onboarding).toBeUndefined();
  });

  it('refuses a setup database save while a dependency transaction holds its lock, so its rollback cannot undo it (#1496 review)', async () => {
    const context = await gatewayOnly({ token: 'setup-token' });
    const configFile = join(context.root, 'zhin.config.yml');
    const before = await readFile(configFile, 'utf8');
    await mkdir(join(context.root, '.zhin'), { recursive: true });
    // Held by a package service (this gateway's or a CLI's) from its snapshot until its rollback has restored the files.
    await writeFile(join(context.root, DEPENDENCY_TRANSACTION_LOCK_FILE), JSON.stringify({ pid: process.pid, nonce: 'transaction' }));
    const body = { dialect: 'sqlite', connection: { filename: 'data/other.sqlite' } };
    const refused = await context.call('POST', '/auth/setup/database', body, 'setup-token');
    expect(refused.status).toBe(409);
    expect(refused.body.message ?? refused.body.error ?? JSON.stringify(refused.body)).toContain(DEPENDENCY_TRANSACTION_BUSY_MESSAGE);
    expect(await readFile(configFile, 'utf8')).toBe(before);
    await rm(join(context.root, DEPENDENCY_TRANSACTION_LOCK_FILE));
    const saved = await context.call('POST', '/auth/setup/database', body, 'setup-token');
    expect(saved.status).toBe(200);
    expect(await readFile(configFile, 'utf8')).toContain('data/other.sqlite');
  });
});

describe('gateway Console event stream', () => {
  class Progress {
    readonly listeners = new Set<(event: GatewayPackageEvent) => void>();
    subscribe(listener: (event: GatewayPackageEvent) => void): () => void {
      this.listeners.add(listener);
      return () => { this.listeners.delete(listener); };
    }
    emit(event: GatewayPackageEvent): void { for (const listener of [...this.listeners]) listener(event); }
  }

  async function serve(instance: FakeInstance, handler?: (request: Request) => Response) {
    if (handler) instance.fetch = async (request) => handler(request);
    const server = new GatewayHttpServer({
      http: { host: '127.0.0.1', port: 0 },
      instance: { transport: () => instance, state: () => (instance.ready ? 'running' : 'stopped') },
    });
    servers.push(server);
    const progress = new Progress();
    registerGatewayEventRoutes({ server, packages: progress, instance: { onChange: (listener) => instance.onRoutes(() => listener()) } });
    await server.listen();
    return { origin: server.address!.origin, progress };
  }

  async function readUntil(reader: ReadableStreamDefaultReader<string>, needle: string): Promise<string> {
    let text = '';
    while (!text.includes(needle)) {
      const next = await reader.read();
      if (next.done) throw new Error(`stream ended before ${needle}: ${text}`);
      text += next.value;
    }
    return text;
  }

  it('streams package progress while the instance is offline and closes once it is back', async () => {
    const instance = new FakeInstance();
    const { origin, progress } = await serve(instance);
    const history = await (await fetch(`${origin}/api/events/history?runtimeId=r1&after=7`)).json();
    expect(history).toEqual({ success: true, data: expect.objectContaining({ runtimeId: 'r1', items: [], latestEventId: 7, hasMore: false, gap: false }) });
    const response = await fetch(`${origin}/api/events`);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    await readUntil(reader, ': gateway');
    progress.emit({ type: 'phase', id: 'tx1', phase: 'package-manager' });
    expect(await readUntil(reader, 'package-manager')).toContain('event: gateway.packages.progress\ndata: {"type":"phase","id":"tx1","phase":"package-manager"}\n\n');
    instance.setReady(true);
    for (;;) if ((await reader.read()).done) break;
  });

  it('splices gateway frames between the instance’s SSE frames', async () => {
    const instance = new FakeInstance();
    instance.ready = true;
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const encoder = new TextEncoder();
    const { origin, progress } = await serve(instance, () => new Response(new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; } }), {
      headers: { 'content-type': 'text/event-stream' },
    }));
    const response = await fetch(`${origin}/api/events`);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    upstream.enqueue(encoder.encode('id: 1\nevent: hmr:reload\nda'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Mid-frame: the gateway frame waits for the boundary.
    progress.emit({ type: 'phase', id: 'tx1', phase: 'done' });
    upstream.enqueue(encoder.encode('ta: {"generation":2}\n\n'));
    const text = await readUntil(reader, '"phase":"done"');
    expect(text).toBe('id: 1\nevent: hmr:reload\ndata: {"generation":2}\n\nevent: gateway.packages.progress\ndata: {"type":"phase","id":"tx1","phase":"done"}\n\n');
    // The merged stream ends with the instance's.
    upstream.close();
    for (;;) if ((await reader.read()).done) break;
  });

  it('serves the progress stream alone on {base}/gateway/packages/progress', async () => {
    const { origin, progress } = await serve(new FakeInstance());
    const response = await fetch(`${origin}/api/gateway/packages/progress`);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    await readUntil(reader, ': gateway packages');
    progress.emit({ type: 'output', id: 'tx1', stream: 'stdout', chunk: 'added 1 package' });
    expect(await readUntil(reader, 'added 1 package')).toContain('event: gateway.packages.progress');
    await reader.cancel();
  });

  it('follows a succeeded plugin enable / disable that changed something with plugin:lifecycle-updated', async () => {
    const { origin, progress } = await serve(new FakeInstance());
    const response = await fetch(`${origin}/api/events`);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    await readUntil(reader, ': gateway');
    const result = (id: string, ok: boolean, changed: boolean) => ({
      id, operation: 'disable', packages: [], ok, status: ok ? 'succeeded' : 'rolledBack', startedAt: 0, finishedAt: 0,
      instance: { before: 'running', after: 'running' },
      ...(ok ? { plugin: { instanceKey: `rss-${id}`, packageName: '@zhin.js/plugin-rss', enabled: false, changed } } : {}),
    }) as never;
    progress.emit({ type: 'result', id: 'unchanged', result: result('unchanged', true, false) });
    progress.emit({ type: 'result', id: 'failed', result: result('failed', false, true) });
    progress.emit({ type: 'result', id: 'changed', result: result('changed', true, true) });
    const text = await readUntil(reader, 'plugin:lifecycle-updated');
    expect(text).toContain('event: plugin:lifecycle-updated\ndata: {"instanceKey":"rss-changed","enabled":false}\n\n');
    expect(text.match(/plugin:lifecycle-updated/gu)).toHaveLength(1);
    await reader.cancel();
    // The progress-only stream carries the transaction frames alone.
    const only = (await fetch(`${origin}/api/gateway/packages/progress`)).body!.pipeThrough(new TextDecoderStream()).getReader();
    await readUntil(only, ': gateway packages');
    progress.emit({ type: 'result', id: 'changed', result: result('again', true, true) });
    const frames = await readUntil(only, '"again"');
    expect(frames).not.toContain('plugin:lifecycle-updated');
    await only.cancel();
  });

  it('skips subscriptions and cancels upstream immediately when request.signal is already aborted', async () => {
    const routes = new Map<string, (request: Request, context: unknown) => Promise<Response> | Response>();
    let upstreamCancelled = false;
    const subscribe = vi.fn(() => () => undefined);
    const onChange = vi.fn(() => () => undefined);
    const fakeServer = {
      apiBase: '/api',
      instanceReady: false,
      route(_method: string, path: string, handler: (request: Request, context: unknown) => Promise<Response> | Response) {
        routes.set(path, handler);
        return () => { routes.delete(path); };
      },
      async forward() {
        return new Response(new ReadableStream<Uint8Array>({
          cancel() { upstreamCancelled = true; },
        }), { headers: { 'content-type': 'text/event-stream' } });
      },
    } as unknown as GatewayHttpServer;

    const unregister = registerGatewayEventRoutes({
      server: fakeServer,
      packages: { subscribe },
      instance: { onChange },
      keepAliveMs: 10,
    });
    try {
      const controller = new AbortController();
      controller.abort();

      // Offline /api/events
      const offlineRes = await routes.get('/api/events')!(new Request('http://localhost/api/events', { signal: controller.signal }), {});
      expect((await offlineRes.body!.getReader().read()).done).toBe(true);

      // /api/gateway/packages/progress
      const progressRes = await routes.get('/api/gateway/packages/progress')!(new Request('http://localhost/api/gateway/packages/progress', { signal: controller.signal }), {});
      expect((await progressRes.body!.getReader().read()).done).toBe(true);

      // Online merged /api/events
      (fakeServer as { instanceReady: boolean }).instanceReady = true;
      const onlineRes = await routes.get('/api/events')!(new Request('http://localhost/api/events', { signal: controller.signal }), {});
      expect((await onlineRes.body!.getReader().read()).done).toBe(true);

      expect(subscribe).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(upstreamCancelled).toBe(true);
    } finally {
      unregister();
    }
  });
});

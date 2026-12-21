import { createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_ROUTE_TABLE } from '@zhin.js/http/bridge';
import { startGateway, type GatewayInstanceTransport, type RunningGateway } from '../../src/http/start-gateway.js';

const fixture = fileURLToPath(new URL('../supervisor/fixtures/fake-instance.mjs', import.meta.url));
const SECRET = 'a-shared-secret-that-is-long-enough-1234';
const PASSWORD = 'correct-horse-battery';
const gateways: RunningGateway[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(gateways.splice(0).map(gateway => gateway.close()));
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

const OFFLINE = {
  ready: false,
  routes: () => EMPTY_ROUTE_TABLE,
  onRoutes: () => () => undefined,
  fetch: async () => new Response(null, { status: 503 }),
  openWebSocket: async () => false,
} as unknown as GatewayInstanceTransport;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
let counter = 0;

function ticket(overrides: Record<string, unknown> = {}, secret = SECRET): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://portal.example', aud: 'deploy-1', sub: 'alice', jti: `t-${++counter}`, iat: now, exp: now + 60, ...overrides };
  const input = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

const CONFIG = `configVersion: 2
plugins: {}
console:
  loginTickets:
    issuers:
      - name: portal
        issuer: https://portal.example
        audience: deploy-1
        secret: \${LOGIN_TICKET_SECRET}
`;

async function start(config = CONFIG) {
  const root = await mkdtemp(join(tmpdir(), 'zhin-login-ticket-'));
  dirs.push(root);
  await writeFile(join(root, 'zhin.config.yml'), config);
  await writeFile(join(root, '.env'), `LOGIN_TICKET_SECRET=${SECRET}\n`);
  const gateway = await startGateway({
    projectRoot: root,
    http: { host: '127.0.0.1', port: 0, token: 'setup-token' },
    supervisor: { spawn: { command: process.execPath, args: [fixture], cwd: root } },
    // No instance: login tickets are the gateway's alone.
    transport: () => OFFLINE,
    startInstance: false,
    packages: false,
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
  expect((await call('POST', '/auth/setup', { username: 'owner', password: PASSWORD }, 'setup-token')).status).toBe(201);
  const iam = gateway.console!.iam()!;
  const alice = await iam.createUser({ username: 'alice', password: PASSWORD, bindings: [{ role: 'viewer' }] });
  return { gateway, call, iam, alice };
}

async function auditOf(iam: Awaited<ReturnType<typeof start>>['iam']) {
  // Audit writes are fire-and-forget.
  await new Promise(resolve => setTimeout(resolve, 50));
  return (await iam.listAudit({ action: 'auth.ticket' })).entries;
}

describe('POST /auth/ticket', () => {
  it('signs in to the mapped account with its own role, once per ticket, and audits it', async () => {
    const { call, iam, alice } = await start();
    const value = ticket();
    const first = await call('POST', '/auth/ticket', { ticket: value });
    expect(first.status).toBe(200);
    expect(first.body.data.user).toMatchObject({ id: alice.id, username: 'alice' });
    const session = first.body.data.token as string;
    const me = await call('GET', '/auth/me', undefined, session);
    expect(me.body.data).toMatchObject({ kind: 'user', user: { username: 'alice' } });
    expect(me.body.data.bindings.map((binding: { role: string }) => binding.role)).toEqual(['viewer']);
    // The viewer role still cannot manage users.
    const create = await call('POST', '/console/request', { type: 'iam.users.create', data: { username: 'mallory', password: PASSWORD }, requestId: 'r1' }, session);
    expect(create.status).toBe(403);

    const replay = await call('POST', '/auth/ticket', { ticket: value });
    expect(replay.status).toBe(401);
    expect(replay.body).toMatchObject({ success: false, code: 'unauthorized' });

    const entries = await auditOf(iam);
    expect(entries.map(entry => [entry.outcome, entry.actor, (entry.detail as { reason?: string }).reason ?? null])).toEqual([
      ['denied', `user:${alice.id}`, 'replayed'],
      ['ok', `user:${alice.id}`, null],
    ]);
    expect(entries[1]!.detail).toEqual({ issuer: 'portal', subject: 'alice' });
  });

  it('answers the same 401 for every refusal and audits the reason', async () => {
    const { call, iam, alice } = await start();
    const refused = [
      ticket({}, `${SECRET}-other`),
      ticket({ aud: 'deploy-2' }),
      ticket({ sub: 'nobody' }),
      'garbage',
    ];
    for (const value of refused) {
      const result = await call('POST', '/auth/ticket', { ticket: value });
      expect(result.status).toBe(401);
      expect(result.body.error).toBe('登录票据无效或已过期');
    }
    await iam.setDisabled(alice.id, true);
    expect((await call('POST', '/auth/ticket', { ticket: ticket() })).status).toBe(401);
    const reasons = (await auditOf(iam)).map(entry => (entry.detail as { reason: string }).reason).reverse();
    expect(reasons).toEqual(['bad_signature', 'audience', 'unknown_user', 'malformed', 'unknown_user']);
  });

  it('refuses every ticket when no issuer is configured, or the block is invalid', async () => {
    for (const config of ['configVersion: 2\nplugins: {}\n', `${CONFIG}        maxAge: 99999\n`]) {
      const { call, iam } = await start(config);
      expect((await call('POST', '/auth/ticket', { ticket: ticket() })).status).toBe(401);
      expect((await auditOf(iam)).map(entry => (entry.detail as { reason: string }).reason)).toEqual(['not_configured']);
      await Promise.all(gateways.splice(0).map(gateway => gateway.close()));
    }
  });
});

describe('gateway store upgrade', () => {
  it('adds the login ticket table to a gateway.db created before it existed', async () => {
    const { openGatewayStore } = await import('../../src/database/gateway-store.js');
    const { LOGIN_TICKET_TABLE } = await import('../../src/iam/tables.js');
    const root = await mkdtemp(join(tmpdir(), 'zhin-login-ticket-store-'));
    dirs.push(root);
    const first = await openGatewayStore(root);
    await first.query(`DROP TABLE "${LOGIN_TICKET_TABLE}"`);
    await first.close();
    const again = await openGatewayStore(root);
    try {
      await again.models.get(LOGIN_TICKET_TABLE)!.insert({ id: 'x', issuer: 'p', user_id: 'u', expires_at: 1, used_at: 1 });
      expect(await again.query(`SELECT id FROM "${LOGIN_TICKET_TABLE}"`)).toEqual([{ id: 'x' }]);
    } finally {
      await again.close();
    }
  });
});

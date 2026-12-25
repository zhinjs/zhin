import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  OAuthAuthentication, OAuthCredential, ProviderAccount, ProviderDefinition, ProviderDriverLease, ProviderExecutionContext, ProviderGraph,
} from '@zhin.js/ai/provider';
import { failureOutcome } from '@zhin.js/ai/provider';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { DatabaseInferenceRepository } from '@zhin.js/agent/runtime';
import { InferenceAuthenticationError, InferenceCredentialStore, credentialMaterialFingerprint, type CredentialPayload, type EnvironmentExpressionSource } from '@zhin.js/agent/runtime';
import { HostAccountRuntime, type InferenceFailureJournal } from '@zhin.js/agent/runtime';
import { RuntimeFailureJournal } from '../../../src/instance/console/runtime-failures.js';
import { expandEnvironmentValue } from '@zhin.js/runtime';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it.each([':-', ':='])('stores a private %s expression offline and resolves missing, empty or present variables at authorization', async operator => {
  for (const environment of [undefined, '', 'actual-environment-key']) {
    const fixture = await setup('api-key');
    const expression = '${SYNTHETIC' + operator + 'private-fallback}';
    fixture.resolveSource.mockImplementation(source => typeof source === 'string' ? undefined
      : expandEnvironmentValue(source.expression, () => environment));
    try {
      await fixture.host.putKey({ account: fixture.account, key: expression, expectedRevision: 0, authContractVersion: '1' });
      expect(fixture.resolveSource).not.toHaveBeenCalled();
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ source: { kind: 'environment-expression', expression } });
      expect((await fixture.store.read(fixture.account))?.payload).not.toHaveProperty('key');
      expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request()))
        .toMatchObject({ token: environment || 'private-fallback' });
      expect(fixture.resolveSource).toHaveBeenCalledOnce();
      const record = await fixture.repo.readCredential({ rootId: '/root', accountId: 'account' });
      expect(JSON.stringify(record)).not.toMatch(/private-fallback|actual-environment-key|SYNTHETIC/);
      expect(JSON.stringify(await fixture.host.status(fixture.account))).not.toMatch(/private-fallback|SYNTHETIC/);
    } finally { await fixture.close(); }
  }
});

it.each(['${SYNTHETIC:-fallback', 'prefix-${SYNTHETIC:-fallback}', '${SYNTHETIC:-${NESTED}}', '${ONE:-a}${TWO:-b}'])('rejects malformed or unsupported private expression %s before storing', async key => {
  const fixture = await setup('api-key');
  try {
    await expect(fixture.host.putKey({ account: fixture.account, key, expectedRevision: 0, authContractVersion: '1' })).rejects.toMatchObject({ code: 'not-authorized' });
    expect(await fixture.store.read(fixture.account)).toBeUndefined();
    expect(fixture.resolveSource).not.toHaveBeenCalled();
  } finally { await fixture.close(); }
});

it('retains material identity when an environment expression resolves to a different key after restart', async () => {
  const fixture = await setup('api-key');
  fixture.resolveSource.mockImplementation(() => fixture.environment.key);
  try {
    await fixture.host.putKey({ account: fixture.account, key: '${SYNTHETIC:-fallback}', expectedRevision: 0, authContractVersion: '1' });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
    fixture.environment.key = 'different-real-identity';
    const rebuilt = fixture.runtime();
    try {
      await expect(rebuilt.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'identity-change' });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'reauthorize', source: { kind: 'environment-expression' } });
    } finally { await rebuilt.close(); }
  } finally { await fixture.close(); }
});
async function setup(method: 'api-key' | 'oauth' | 'none', source?: string, extra: { cleanupFailed?: (message: string) => void; requiresClientSecret?: boolean; failureJournal?: () => InferenceFailureJournal } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'inference-account-'));
  const db = createDatabaseHost({ dialect: 'sqlite', filename: join(directory, 'state.sqlite') });
  const repo = new DatabaseInferenceRepository({ database: db, normalizeGraph: value => structuredClone(value) as ProviderGraph });
  const account: ProviderAccount = { id: 'account', rootId: '/root', ownerId: 'host', revision: 1,
    serviceId: 'service', incarnation: 'account-incarnation', authentication: method === 'oauth' ? { method } : { method, ...(source ? { source } : {}) } };
  const service = { id: 'service', rootId: '/root', ownerId: 'host', revision: 1,
    driver: { id: 'fixture', owner: 'root/provider', contractVersion: '1' }, options: {}, models: {} };
  const graph: ProviderGraph = { rootId: '/root', revision: 1, services: { service }, accounts: { account }, profiles: {}, purposes: { defaults: {} } };
  const refresh = vi.fn<OAuthAuthentication<unknown>['refresh']>(async (): Promise<OAuthCredential> => ({ accessToken: 'new-access', refreshToken: 'rotated-refresh', expiresAt: 5000 }));
  const complete = vi.fn<OAuthAuthentication<unknown>['complete']>(async (): Promise<OAuthCredential> => ({ accessToken: 'logged-in', refreshToken: 'login-refresh', expiresAt: 5000 }));
  const prepare = vi.fn<NonNullable<OAuthAuthentication<unknown>['prepare']>>(async ({ credential }): Promise<OAuthCredential> => ({ ...credential,
    subject: 'verified-subject', preparation: { status: 'ready' }, metadata: { projectId: 'real-synthetic-project' } }));
  const release = vi.fn(async () => {});
  const definition: ProviderDefinition<unknown, unknown> = { id: 'fixture', contractVersion: '1',
    serviceSchema: { parse: input => input }, models: service => service.models, authentication: { methods: [method], ...(method === 'oauth' ? { oauth: {
      contractVersion: '1', redirectUri: 'http://localhost:1455/auth/callback', ...(extra.requiresClientSecret ? { requiresClientSecret: true } : {}), begin: async () => ({ authorizationUrl: 'https://provider.example/authorize', state: 'synthetic-state', privateState: { verifier: 'private-verifier' } }),
      complete, refresh, prepare,
    } } : {}) },
    targets: () => ({ authentication: ['https://provider.example/token'], inference: ['https://provider.example/v1'] }),
    createExecution: () => ({}),
  };
  const lease = (): ProviderDriverLease => ({ reference: service.driver, definition, release });
  const store = new InferenceCredentialStore({ directory: join(directory, 'secrets'), repository: repo });
  const environment = { key: 'environment-key-one' };
  const resolveSource = vi.fn<(source: string | EnvironmentExpressionSource) => string | undefined>(() => environment.key);
  const runtime = () => new HostAccountRuntime({ hostOwnerId: 'host', repository: repo, credentials: store, drivers: { acquire: async () => lease() },
    fetch: () => vi.fn(async () => new Response('{}')),
    allowTarget: ({ target }) => target.origin === 'https://provider.example', resolveSource, now: () => 1000,
    ...(extra.cleanupFailed ? { cleanupFailed: extra.cleanupFailed } : {}),
    ...(extra.failureJournal ? { failureJournal: extra.failureJournal() } : {}) });
  const host = runtime();
  const execution: ProviderExecutionContext = { binding: { graphRevision: 1, account, service,
    model: { id: 'model', kinds: ['language'], protocol: 'fixture' },
    profile: { id: 'profile', rootId: '/root', ownerId: 'host', revision: 1, accountId: 'account', model: 'model', parameters: {} } },
    context: { rootId: '/root', ownerId: 'host', hostOwnerId: 'host', operationId: 'operation', sessionKey: 'session' },
    driver: definition, retainDriver: lease };
  await db.start();
  await repo.commit({ rootId: '/root', expectedRevision: 0, mutationId: 'initial', fingerprint: 'initial', graph, result: null });
  const seed = async (credential: OAuthCredential) => {
    const record = await store.seal({ account, revision: 1, authContractVersion: '1', payload: { status: 'ready', method: 'oauth', credential } });
    expect(await repo.commitCredential({ rootId: '/root', write: { accountId: account.id, expectedRevision: 0, expectedIncarnation: account.incarnation, record } })).toEqual({ status: 'committed' });
  };
  const request = (signal = new AbortController().signal) => ({ target: new URL('https://provider.example/v1/request'), signal });
  return { db, repo, account, graph, store, host, runtime, execution, definition, environment, resolveSource, refresh, complete, prepare, release, seed, request,
    async close() { await host.close(); await db.stop(); await rm(directory, { recursive: true, force: true }); } };
}

it('keeps real API key material encrypted and validates the bound owner and request target', async () => {
  const fixture = await setup('api-key');
  try {
    await fixture.host.putKey({ account: fixture.account, key: 'private-synthetic-api-key', expectedRevision: 0, authContractVersion: '1' });
    const record = await fixture.repo.readCredential({ rootId: '/root', accountId: 'account' });
    expect(JSON.stringify(record)).not.toContain('private-synthetic-api-key');
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'private-synthetic-api-key', revision: '1' });
    await expect(fixture.host.createPort(fixture.execution).authorize({ ...fixture.request(), target: new URL('https://other.example') }))
      .rejects.toMatchObject({ code: 'target-denied' });
    await expect(fixture.store.read({ ...fixture.account, ownerId: 'another-owner' })).rejects.toMatchObject({ code: 'integrity' });
    expect((await fixture.repo.readGraph({ rootId: '/root' }))?.revision).toBe(1);
  } finally { await fixture.close(); }
});

it('projects a no-authentication account as ready without reading or inventing credentials', async () => {
  const fixture = await setup('none'), read = vi.spyOn(fixture.store, 'read');
  try {
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'ready', revision: 0 });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toEqual({ headers: {}, revision: 'none' });
    expect(read).not.toHaveBeenCalled(); expect(fixture.resolveSource).not.toHaveBeenCalled();
    expect(await fixture.repo.readCredential({ rootId: '/root', accountId: fixture.account.id })).toBeUndefined();
  } finally { await fixture.close(); }
});

it('persists an exchanged token before read-only preparation and retries preparation without replaying exchange', async () => {
  const fixture = await setup('oauth');
  fixture.complete.mockResolvedValue({ accessToken: 'logged-in', refreshToken: 'login-refresh', expiresAt: 5000, preparation: { status: 'required' } });
  fixture.prepare.mockRejectedValueOnce(new Error('synthetic read-only lookup unavailable'));
  try {
    const signal = new AbortController().signal, login = await fixture.host.beginLogin({ account: fixture.account, signal });
    await fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'authenticated', preparation: 'required', revision: 2 });
    expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'ready', credential: { accessToken: 'logged-in' } });
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'not-prepared' });
    await fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 2, signal });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'ready', revision: 3 });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'logged-in', metadata: { projectId: 'real-synthetic-project' } });
    expect(fixture.complete).toHaveBeenCalledOnce(); expect(fixture.prepare).toHaveBeenCalledTimes(2);
    expect(fixture.refresh).not.toHaveBeenCalled();
  } finally { await fixture.close(); }
});

it('reports a driver preparation failure with its code and upstream status, never swallowing it', async () => {
  const warnings: string[] = [];
  const fixture = await setup('oauth', undefined, { cleanupFailed: message => warnings.push(message) });
  const failure = Object.assign(new Error('Provider account preparation: project-unavailable'), {
    name: 'ProviderPreparationError', code: 'project-unavailable', status: 403, reason: 'SERVICE_DISABLED', step: 'onboard-user', secret: 'private-synthetic-token' });
  fixture.complete.mockResolvedValue({ accessToken: 'logged-in', refreshToken: 'login-refresh', expiresAt: 5000, preparation: { status: 'required' } });
  fixture.prepare.mockRejectedValue(failure);
  try {
    const signal = new AbortController().signal, login = await fixture.host.beginLogin({ account: fixture.account, signal });
    await fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
    expect(warnings).toEqual(['Account preparation failed: code=project-unavailable step=onboard-user upstreamStatus=403 reason=SERVICE_DISABLED']);
    // /login/complete answers 200 with this status view: the failure is visible without calling prepare again.
    const preparationFailure = { code: 'project-unavailable', upstreamStatus: 403, reason: 'SERVICE_DISABLED', step: 'onboard-user' };
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'authenticated', preparation: 'required', revision: 2, preparationFailure });
    await expect(fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 2, signal })).rejects.toMatchObject({
      code: 'preparation-failed', preparation: { code: 'project-unavailable', status: 403, reason: 'SERVICE_DISABLED', step: 'onboard-user' } });
    expect(warnings).toHaveLength(2);
    expect(warnings.join('\n')).not.toContain('private-synthetic-token'); expect(warnings.join('\n')).not.toContain('logged-in');
    const view = await fixture.host.status(fixture.account);
    expect(view).toEqual({ status: 'authenticated', preparation: 'required', revision: 2, preparationFailure });
    expect(JSON.stringify(view)).not.toContain('private-synthetic-token');
    // The memory-only failure is regenerated by each prepare attempt: a later failure replaces the earlier reason.
    fixture.prepare.mockRejectedValueOnce(Object.assign(new Error('Provider account preparation: project-unavailable'), {
      name: 'ProviderPreparationError', code: 'project-unavailable', status: 200, reason: 'project-required', step: 'onboard-operation' }));
    await expect(fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 2, signal })).rejects.toMatchObject({ code: 'preparation-failed' });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'authenticated', preparation: 'required', revision: 2,
      preparationFailure: { code: 'project-unavailable', upstreamStatus: 200, reason: 'project-required', step: 'onboard-operation' } });
    // A successful preparation clears the stored failure.
    fixture.prepare.mockReset();
    fixture.prepare.mockImplementation(async ({ credential }) => ({ ...credential, preparation: { status: 'ready' as const } }));
    await fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 2, signal });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'ready', revision: 3 });
  } finally { await fixture.close(); }
});

it('writes a preparation failure through the runtime failure journal and restores it after a restart (#1270)', async () => {
  const journalDir = await mkdtemp(join(tmpdir(), 'inference-journal-'));
  const file = join(journalDir, 'runtime-failures.json');
  let journal = new RuntimeFailureJournal(file, { now: () => 1000 });
  const fixture = await setup('oauth', undefined, { failureJournal: () => journal });
  fixture.complete.mockResolvedValue({ accessToken: 'logged-in', refreshToken: 'login-refresh', expiresAt: 5000, preparation: { status: 'required' } });
  fixture.prepare.mockRejectedValue(Object.assign(new Error('Provider account preparation: project-unavailable'), {
    name: 'ProviderPreparationError', code: 'project-unavailable', status: 200, reason: 'UNSUPPORTED_CLIENT', step: 'onboard-operation' }));
  try {
    const signal = new AbortController().signal, login = await fixture.host.beginLogin({ account: fixture.account, signal });
    await fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
    expect(journal.get('account', 'account')).toMatchObject({ code: 'project-unavailable', category: 'preparation',
      step: 'onboard-operation', reason: 'UNSUPPORTED_CLIENT', upstreamStatus: 200, credentialRevision: 2, count: 1 });
    await journal.close();
    // Restart: a new process-local runtime has no memory of the failure; the journal still has it.
    journal = new RuntimeFailureJournal(file, { now: () => 2000 });
    const restarted = fixture.runtime();
    try {
      expect(await restarted.status(fixture.account)).toEqual({ status: 'authenticated', preparation: 'required', revision: 2,
        preparationFailure: { code: 'project-unavailable', upstreamStatus: 200, reason: 'UNSUPPORTED_CLIENT', step: 'onboard-operation', restored: true, at: 1000 } });
      // A success clears it.
      fixture.prepare.mockReset();
      fixture.prepare.mockImplementation(async ({ credential }) => ({ ...credential, preparation: { status: 'ready' as const } }));
      await restarted.prepareLogin({ account: fixture.account, expectedRevision: 2, signal });
      expect(journal.get('account', 'account')).toBeUndefined();
    } finally { await restarted.close(); }
  } finally { await fixture.close(); await rm(journalDir, { recursive: true, force: true }); }
});

it('journals the latest failed model call of an account and clears it on the next success (#1270)', async () => {
  const journal = new RuntimeFailureJournal(join(await mkdtemp(join(tmpdir(), 'inference-journal-')), 'f.json'));
  const fixture = await setup('api-key', undefined, { failureJournal: () => journal });
  try {
    const responses = [new Response('', { status: 429 }), new Response('{}', { status: 200 })];
    const observed = fixture.host.observeCalls(fixture.account, async () => responses.shift()!);
    await observed('https://provider.example/v1');
    expect(journal.get('model', 'account')).toMatchObject({ code: 'rate-limit', upstreamStatus: 429,
      message: 'Model call failed: outcome=rate-limit upstreamStatus=429' });
    await observed('https://provider.example/v1');
    expect(journal.get('model', 'account')).toBeUndefined();
  } finally { await fixture.close(); }
});

it('clears journaled failures of the old credential when a new one is published (re-login, #1270)', async () => {
  const journal = new RuntimeFailureJournal(join(await mkdtemp(join(tmpdir(), 'inference-journal-')), 'f.json'));
  const fixture = await setup('oauth', undefined, { failureJournal: () => journal });
  try {
    journal.record({ source: 'account', subject: 'account', code: 'project-unavailable', category: 'preparation', message: 'x', credentialRevision: 0 });
    journal.record({ source: 'model', subject: 'account', code: 'auth', category: 'auth', message: 'x', upstreamStatus: 401 });
    const signal = new AbortController().signal, login = await fixture.host.beginLogin({ account: fixture.account, signal });
    await fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
    expect((await fixture.host.status(fixture.account)).revision).toBeGreaterThan(0);
    expect(journal.list()).toEqual([]);
  } finally { await fixture.close(); }
});

it('keeps the journaled model failure across a periodic token refresh of the same identity (#1278)', async () => {
  const journal = new RuntimeFailureJournal(join(await mkdtemp(join(tmpdir(), 'inference-journal-')), 'f.json'));
  const fixture = await setup('oauth', undefined, { failureJournal: () => journal });
  try {
    await fixture.seed({ accessToken: 'expired', refreshToken: 'refresh', expiresAt: 1 });
    journal.record({ source: 'model', subject: 'account', code: 'rate-limit', category: 'rate-limit', message: 'x', upstreamStatus: 429 });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'new-access' });
    expect(fixture.refresh).toHaveBeenCalledOnce();
    expect((await fixture.host.status(fixture.account)).revision).toBeGreaterThan(1);
    expect(journal.get('model', 'account')).toMatchObject({ code: 'rate-limit', upstreamStatus: 429 });
  } finally { await fixture.close(); }
});

it('ignores a journaled preparation failure of another credential revision', async () => {
  const journal = new RuntimeFailureJournal(join(await mkdtemp(join(tmpdir(), 'inference-journal-')), 'f.json'));
  journal.record({ source: 'account', subject: 'account', code: 'project-unavailable', category: 'preparation', message: 'x', credentialRevision: 1 });
  const fixture = await setup('oauth', undefined, { failureJournal: () => journal });
  try {
    await fixture.seed({ accessToken: 'a', refreshToken: 'r', expiresAt: 5000, preparation: { status: 'required' } });
    // The seeded credential is revision 1: matches.
    expect((await fixture.host.status(fixture.account)).preparationFailure).toMatchObject({ code: 'project-unavailable' });
    journal.record({ source: 'account', subject: 'account', code: 'project-unavailable', category: 'preparation', message: 'x', credentialRevision: 7 });
    expect((await fixture.host.status(fixture.account)).preparationFailure).toBeUndefined();
  } finally { await fixture.close(); }
});

it('refuses to begin a confidential-client login without a client secret as a precondition, not an outage', async () => {
  const fixture = await setup('oauth', undefined, { requiresClientSecret: true });
  try {
    await expect(fixture.host.beginLogin({ account: fixture.account, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'client-secret-required' });
  } finally { await fixture.close(); }
});

it('does not reinterpret a token through a different OAuth authentication contract during preparation', async () => {
  const fixture = await setup('oauth');
  try {
    await fixture.seed({ accessToken: 'existing', refreshToken: 'refresh', preparation: { status: 'required' } });
    Object.defineProperty(fixture.definition.authentication.oauth!, 'contractVersion', { value: 'different-contract' });
    await expect(fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 1, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'conflict' });
    expect(fixture.prepare).not.toHaveBeenCalled(); expect(fixture.complete).not.toHaveBeenCalled();
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'authenticated', preparation: 'required', revision: 1 });
  } finally { await fixture.close(); }
});

it('a cancelled old exchange cannot remove the ownership of a newer pending login', async () => {
  const fixture = await setup('oauth'), entered = deferred<void>(), response = deferred<OAuthCredential>();
  fixture.complete.mockImplementationOnce(async () => { entered.resolve(); return response.promise; });
  try {
    const signal = new AbortController().signal;
    const oldLogin = await fixture.host.beginLogin({ account: fixture.account, signal });
    const completion = fixture.host.completeLogin({ account: fixture.account, ...oldLogin, code: 'old', signal });
    const rejected = expect(completion).rejects.toMatchObject({ code: 'outcome-unknown' });
    await entered.promise; await fixture.host.cancelLogin({ account: fixture.account, loginId: oldLogin.loginId });
    const replacement = await fixture.host.beginLogin({ account: fixture.account, signal });
    response.resolve({ accessToken: 'cancelled-late', refreshToken: 'late-refresh' }); await rejected;
    expect(await fixture.host.beginLogin({ account: fixture.account, signal })).toEqual(replacement);
    expect(fixture.release).toHaveBeenCalledOnce();
    await fixture.host.cancelLogin({ account: fixture.account, loginId: replacement.loginId });
    expect(fixture.release).toHaveBeenCalledTimes(2);
  } finally { await fixture.close(); }
});

it('accepts a declared lowercase Host environment reference but rejects personal environment access before resolution', async () => {
  const fixture = await setup('api-key', 'env://synthetic_Key');
  try {
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
    expect(fixture.resolveSource).toHaveBeenCalledOnce(); fixture.resolveSource.mockClear();
    const account = { ...fixture.account, ownerId: 'personal' };
    await fixture.repo.commit({ rootId: '/root', expectedRevision: 1, mutationId: 'personal', fingerprint: 'personal',
      graph: { ...fixture.graph, revision: 2, accounts: { account } }, result: null });
    const execution = { ...fixture.execution, binding: { ...fixture.execution.binding, account } };
    await expect(fixture.host.createPort(execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'not-authorized' });
    expect(fixture.resolveSource).not.toHaveBeenCalled();
  } finally { await fixture.close(); }
});

it('does not replace a disconnected account identity with an unverified different API key', async () => {
  const fixture = await setup('api-key');
  try {
    await fixture.host.putKey({ account: fixture.account, key: 'first-key', expectedRevision: 0, authContractVersion: '1' });
    await fixture.host.disconnect({ account: fixture.account, expectedRevision: 1, authContractVersion: '1' });
    await expect(fixture.host.putKey({ account: fixture.account, key: 'changed-key', expectedRevision: 2, authContractVersion: '1' }))
      .rejects.toMatchObject({ code: 'identity-change' });
    expect(await fixture.host.status(fixture.account)).toMatchObject({ status: 'disconnected' });
    // The operator confirmed the change: the new key becomes the account's identity.
    await fixture.host.putKey({ account: fixture.account, key: 'changed-key', expectedRevision: 2, authContractVersion: '1', replace: true });
    expect(await fixture.host.status(fixture.account)).toMatchObject({ status: 'ready' });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'changed-key' });
    await expect(fixture.host.putKey({ account: fixture.account, key: 'first-key', expectedRevision: 3, authContractVersion: '1' }))
      .rejects.toMatchObject({ code: 'identity-change' });
  } finally { await fixture.close(); }
});

it('takes the identity of an environment expression that replaces a stored key', async () => {
  const fixture = await setup('api-key');
  fixture.resolveSource.mockImplementation(() => fixture.environment.key);
  try {
    await fixture.host.putKey({ account: fixture.account, key: 'first-key', expectedRevision: 0, authContractVersion: '1' });
    await fixture.host.putKey({ account: fixture.account, key: '${SYNTHETIC:-fallback}', expectedRevision: 1, authContractVersion: '1', replace: true });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
    expect(await fixture.host.status(fixture.account)).toMatchObject({ status: 'ready' });
  } finally { await fixture.close(); }
});

it.each(['putKey', 'committed'] as const)('forgets the failures of the previous key once another is saved (%s)', async via => {
  const cleared: string[] = [];
  const journal = { record: vi.fn(), get: () => undefined, clear: (source: string) => { cleared.push(source); } } as unknown as InferenceFailureJournal;
  const fixture = await setup('api-key', undefined, { failureJournal: () => journal });
  try {
    await fixture.host.putKey({ account: fixture.account, key: 'mistyped-key', expectedRevision: 0, authContractVersion: '1' });
    await fixture.host.observeCalls(fixture.account, async () => new Response('', { status: 401 }))('https://provider.example/v1/request');
    expect(await fixture.host.status(fixture.account)).toMatchObject({ lastCall: { status: 401 } });
    cleared.length = 0;
    const input = { account: fixture.account, key: 'right-key', expectedRevision: 1, authContractVersion: '1', replace: true };
    if (via === 'putKey') await fixture.host.putKey(input);
    else {
      const write = await fixture.host.prepareKey(input);
      expect(await fixture.repo.commitCredential({ rootId: '/root', write })).toEqual({ status: 'committed' });
      await fixture.host.committed({ graph: fixture.graph, removedAccounts: [], credentials: [write] });
    }
    expect((await fixture.host.status(fixture.account)).lastCall).toBeUndefined();
    expect(cleared.sort()).toEqual(['account', 'model']);
  } finally { await fixture.close(); }
});

it('keeps a successful refresh result when releasing its Driver lease fails', async () => {
  const fixture = await setup('oauth');
  fixture.release.mockRejectedValue(new Error('synthetic cleanup failure'));
  try {
    await fixture.seed({ accessToken: 'expired', refreshToken: 'refresh', expiresAt: 1 });
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'new-access' });
    expect(await fixture.host.status(fixture.account)).toMatchObject({ status: 'ready' });
    expect(fixture.refresh).toHaveBeenCalledOnce();
  } finally { await fixture.close(); }
});

it('completes a pasted exact callback once and rejects a wrong URI, state or account before exchanging', async () => {
  const fixture = await setup('oauth');
  try {
    const signal = new AbortController().signal;
    const login = await fixture.host.beginLogin({ account: fixture.account, signal });
    expect(login.redirectUri).toBe('http://localhost:1455/auth/callback');
    for (const callbackUrl of ['http://localhost:1455/wrong?code=c&state=synthetic-state',
      'https://evil.test/auth/callback?code=c&state=synthetic-state', 'http://localhost:1455/auth/callback?code=c&state=wrong']) {
      await expect(fixture.host.completeCallback({ account: fixture.account, loginId: login.loginId, callbackUrl, signal })).rejects.toMatchObject({ code: 'not-authorized' });
    }
    await expect(fixture.host.completeCallback({ account: { ...fixture.account, id: 'another' }, loginId: login.loginId,
      callbackUrl: 'http://localhost:1455/auth/callback?code=c&state=synthetic-state', signal })).rejects.toMatchObject({ code: 'not-authorized' });
    expect(fixture.complete).not.toHaveBeenCalled();
    await fixture.host.completeCallback({ account: fixture.account, loginId: login.loginId,
      callbackUrl: 'http://localhost:1455/auth/callback?code=c&state=synthetic-state', signal });
    expect(fixture.complete).toHaveBeenCalledOnce();
    await expect(fixture.host.completeCallback({ account: fixture.account, loginId: login.loginId,
      callbackUrl: 'http://localhost:1455/auth/callback?code=c&state=synthetic-state', signal })).rejects.toMatchObject({ code: 'not-authorized' });
    expect(fixture.complete).toHaveBeenCalledOnce();
  } finally { await fixture.close(); }
});

it('cannot reactivate a cancelled in-flight login when its provider ignores the cancellation signal', async () => {
  const fixture = await setup('oauth'), entered = deferred<void>(), response = deferred<OAuthCredential>();
  fixture.complete.mockImplementation(async () => { entered.resolve(); return response.promise; });
  try {
    const signal = new AbortController().signal, login = await fixture.host.beginLogin({ account: fixture.account, signal });
    const completion = fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
    const rejected = expect(completion).rejects.toMatchObject({ code: 'outcome-unknown' });
    await entered.promise;
    await fixture.host.cancelLogin({ account: fixture.account, loginId: login.loginId });
    response.resolve({ accessToken: 'late-token', refreshToken: 'late-refresh' });
    await rejected;
    expect(await fixture.host.status(fixture.account)).toMatchObject({ status: 'uncertain' });
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'outcome-unknown' });
    expect(fixture.complete).toHaveBeenCalledOnce();
  } finally { await fixture.close(); }
});

it('does not treat a changed environment key as the same account across a rebuilt Host runtime', async () => {
  const fixture = await setup('api-key', 'env://SYNTHETIC_KEY');
  try {
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
    fixture.environment.key = 'environment-key-two';
    const rebuilt = fixture.runtime();
    try {
      await expect(rebuilt.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'identity-change' });
      expect(await rebuilt.status(fixture.account)).toEqual({ status: 'reauthorize', revision: 2 });
      await expect(rebuilt.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'reauthorize' });
    } finally { await rebuilt.close(); }
  } finally { await fixture.close(); }
});

it('refreshes once for concurrent callers and retains the exact Driver after the first waiter is cancelled', async () => {
  const fixture = await setup('oauth');
  const entered = deferred<void>(), result = deferred<OAuthCredential>();
  fixture.refresh.mockImplementation(async () => { entered.resolve(); return result.promise; });
  try {
    await fixture.seed({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1 });
    const cancelled = new AbortController();
    const first = fixture.host.createPort(fixture.execution).authorize(fixture.request(cancelled.signal));
    const denied = expect(first).rejects.toBeInstanceOf(Error);
    await entered.promise;
    const second = fixture.host.createPort(fixture.execution).authorize(fixture.request());
    cancelled.abort(new Error('one caller cancelled'));
    await denied;
    expect(fixture.refresh).toHaveBeenCalledOnce(); expect(fixture.release).not.toHaveBeenCalled();
    result.resolve({ accessToken: 'new-access', refreshToken: 'new-refresh', expiresAt: 5000 });
    expect(await second).toMatchObject({ token: 'new-access', revision: '3' });
    expect(fixture.release).toHaveBeenCalledOnce();
    expect((await fixture.repo.readGraph({ rootId: '/root' }))?.revision).toBe(1);
    expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'new-access' });
    expect(fixture.refresh).toHaveBeenCalledOnce();
  } finally { await fixture.close(); }
});

it('persists unknown external refresh outcomes without retrying on a later or rebuilt operation', async () => {
  const fixture = await setup('oauth');
  fixture.refresh.mockRejectedValue(Object.assign(new Error('private upstream body is not exposed'), { code: 'outcome-unknown' }));
  try {
    await fixture.seed({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1 });
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'outcome-unknown' });
    const rebuilt = fixture.runtime();
    try {
      await expect(rebuilt.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'outcome-unknown' });
      expect(fixture.refresh).toHaveBeenCalledOnce();
      expect(await rebuilt.status(fixture.account)).toEqual({ status: 'uncertain', revision: 3, failure: { kind: 'transport-unknown' } });
    } finally { await rebuilt.close(); }
  } finally { await fixture.close(); }
});

it('retains the original identity and an uncertain outcome when refresh proves a different subject', async () => {
  const fixture = await setup('oauth');
  fixture.refresh.mockResolvedValue({
    accessToken: 'subject-b-token',
    refreshToken: 'rotated-b',
    expiresAt: 5000,
    subject: 'subject-b',
  });
  try {
    await fixture.seed({
      accessToken: 'expired-a',
      refreshToken: 'refresh-a',
      expiresAt: 1,
      subject: 'subject-a',
    });
    await expect(
      fixture.host.createPort(fixture.execution).authorize(fixture.request())
    ).rejects.toMatchObject({ code: 'identity-change' });
    const saved = await fixture.store.read(fixture.account);
    expect(saved?.payload).toMatchObject({ status: 'uncertain', subject: 'subject-a' });
    expect(saved?.payload).not.toHaveProperty('credential');
    expect(saved?.record.incarnation).toBe(fixture.account.incarnation);
    const rebuilt = fixture.runtime();
    try {
      await expect(
        rebuilt.createPort(fixture.execution).authorize(fixture.request())
      ).rejects.toMatchObject({ code: 'outcome-unknown' });
      expect(fixture.refresh).toHaveBeenCalledOnce();
    } finally {
      await rebuilt.close();
    }
  } finally {
    await fixture.close();
  }
});

it.each(['subject-a', undefined])(
  'preserves the proven subject through refresh reporting %s',
  async (subject) => {
    const fixture = await setup('oauth');
    fixture.refresh.mockResolvedValue({
      accessToken: 'refreshed-a',
      refreshToken: 'rotated-a',
      expiresAt: 5000,
      ...(subject ? { subject } : {}),
    });
    try {
      await fixture.seed({
        accessToken: 'expired-a',
        refreshToken: 'refresh-a',
        expiresAt: 1,
        subject: 'subject-a',
      });
      expect(
        await fixture.host.createPort(fixture.execution).authorize(fixture.request())
      ).toMatchObject({ token: 'refreshed-a' });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({
        status: 'ready',
        subject: 'subject-a',
      });
      expect(fixture.refresh).toHaveBeenCalledOnce();
    } finally {
      await fixture.close();
    }
  }
);
it.each([
  { code: 'not-submitted', credentialInvalid: false, expected: 'not-submitted' },
  { code: 'rejected', credentialInvalid: false, expected: 'rejected' },
  { code: 'rejected', credentialInvalid: true, expected: 'reauthorize' },
])('preserves the meaning of a $code refresh result with credentialInvalid=$credentialInvalid', async failure => {
  const fixture = await setup('oauth');
  fixture.refresh.mockRejectedValue(Object.assign(new Error('synthetic OAuth failure'), failure));
  try {
    await fixture.seed({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1 });
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: failure.expected });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: failure.credentialInvalid ? 'reauthorize' : 'ready', revision: 3 });
    if (!failure.credentialInvalid) expect((await fixture.store.read(fixture.account))?.payload)
      .toEqual({ status: 'ready', method: 'oauth', credential: { accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1 } });
    expect(fixture.refresh).toHaveBeenCalledOnce();
  } finally { await fixture.close(); }
});

it('keeps a single pending login per account, releases it on cancel and refuses its consumed nonce', async () => {
  const fixture = await setup('oauth');
  try {
    const input = { account: fixture.account, signal: new AbortController().signal };
    const [first, second] = await Promise.all([fixture.host.beginLogin(input), fixture.host.beginLogin(input)]);
    expect(first).toEqual(second);
    expect(fixture.release).not.toHaveBeenCalled();
    await fixture.host.cancelLogin({ account: fixture.account, loginId: first.loginId });
    expect(fixture.release).toHaveBeenCalledOnce();
    await expect(fixture.host.completeLogin({ account: fixture.account, ...first, code: 'obsolete', signal: input.signal }))
      .rejects.toMatchObject({ code: 'not-authorized' });
    const third = await fixture.host.beginLogin(input);
    expect(third.loginId).not.toBe(first.loginId);
    await fixture.host.cancelLogin({ account: fixture.account, loginId: third.loginId });
    expect(fixture.release).toHaveBeenCalledTimes(2);
  } finally { await fixture.close(); }
});

it('records a disconnect version even before the first login has any credential, rejecting a late callback without exchanging', async () => {
  const fixture = await setup('oauth');
  try {
    const login = await fixture.host.beginLogin({ account: fixture.account, signal: new AbortController().signal });
    expect(JSON.stringify(login)).not.toContain('private-verifier');
    await fixture.host.disconnect({ account: fixture.account, expectedRevision: 0, authContractVersion: '1' });
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 1 });
    await expect(fixture.host.completeLogin({ account: fixture.account, ...login, code: 'late-code', signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'not-authorized' });
    expect(fixture.complete).not.toHaveBeenCalled();
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'disconnected' });
  } finally { await fixture.close(); }
});

it('cannot publish a late exchange over a disconnected account, even if a provider ignores cancellation', async () => {
  const fixture = await setup('oauth');
  const entered = deferred<void>(), result = deferred<OAuthCredential>();
  fixture.complete.mockImplementation(async () => { entered.resolve(); return result.promise; });
  try {
    const login = await fixture.host.beginLogin({ account: fixture.account, signal: new AbortController().signal });
    const completion = fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal: new AbortController().signal });
    // Cancellation after submission is an unknown remote outcome, not a fresh code exchange or a failed submission.
    const rejected = expect(completion).rejects.toMatchObject({ code: 'outcome-unknown' });
    await entered.promise;
    await fixture.host.disconnect({ account: fixture.account, expectedRevision: 1, authContractVersion: '1' });
    result.resolve({ accessToken: 'must-not-publish', refreshToken: 'must-not-publish-refresh' });
    await rejected;
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 2 });
    await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'disconnected' });
  } finally { await fixture.close(); }
});

it.each(['late-result', 'signal-rejection'] as const)(
  'preserves unknown exchange outcome and disconnected local state with an observing provider (%s)',
  async settlement => {
    const fixture = await setup('oauth');
    const entered = deferred<AbortSignal>(), result = deferred<OAuthCredential>();
    const aborted = vi.fn();
    fixture.complete.mockImplementation(async ({ signal }) => {
      // Real transports listen before submission; this makes the first abort reason observable.
      signal.addEventListener('abort', aborted, { once: true });
      entered.resolve(signal);
      const credential = await result.promise;
      if (settlement === 'signal-rejection') signal.throwIfAborted();
      return credential;
    });
    try {
      const signal = new AbortController().signal;
      const login = await fixture.host.beginLogin({ account: fixture.account, signal });
      const completion = fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
      const rejected = expect(completion).rejects.toMatchObject({ code: 'outcome-unknown' });
      const exchangeSignal = await entered.promise;
      expect((await fixture.store.read(fixture.account))?.payload.status).toBe('exchange-pending');
      await fixture.host.disconnect({ account: fixture.account, expectedRevision: 1, authContractVersion: '1' });
      expect(aborted).toHaveBeenCalledOnce();
      expect(exchangeSignal.reason).toMatchObject({ code: 'disconnected' });
      result.resolve({ accessToken: 'must-not-publish', refreshToken: 'must-not-publish-refresh' });
      await rejected;
      expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 2 });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'disconnected' });
      await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'disconnected' });
      expect(fixture.complete).toHaveBeenCalledOnce();
      expect(fixture.prepare).not.toHaveBeenCalled();
      expect(fixture.release).toHaveBeenCalledOnce();
    } finally { result.resolve({ accessToken: 'unused' }); await fixture.close(); }
  },
);

it('reports an already cancelled exchange as not submitted without calling the provider', async () => {
  const fixture = await setup('oauth');
  try {
    const controller = new AbortController();
    const login = await fixture.host.beginLogin({ account: fixture.account, signal: controller.signal });
    controller.abort(new Error('synthetic cancellation before exchange'));
    await expect(fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal: controller.signal }))
      .rejects.toMatchObject({ code: 'not-submitted' });
    expect(fixture.complete).not.toHaveBeenCalled();
    expect(fixture.prepare).not.toHaveBeenCalled();
    expect(fixture.release).toHaveBeenCalledOnce();
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'reauthorize', revision: 2 });
  } finally { await fixture.close(); }
});

it.each((['not-submitted', 'rejected', 'identity-change', 'conflict'] as const).flatMap(code =>
  [false, true].map(cancelled => ({ code, cancelled }))))(
  'preserves a concrete exchange error $code (cancelled=$cancelled)', async ({ code, cancelled }) => {
    const fixture = await setup('oauth');
    const failure = new InferenceAuthenticationError(code);
    const entered = deferred<void>(), proceed = deferred<void>();
    fixture.complete.mockImplementation(async () => { entered.resolve(); await proceed.promise; throw failure; });
    try {
      const controller = new AbortController(), signal = controller.signal;
      const login = await fixture.host.beginLogin({ account: fixture.account, signal });
      const completion = fixture.host.completeLogin({ account: fixture.account, ...login, code: 'synthetic-code', signal });
      const rejected = expect(completion).rejects.toBe(failure);
      await entered.promise;
      if (cancelled) controller.abort(new Error('synthetic cancellation distinct from provider failure'));
      proceed.resolve();
      await rejected;
      expect(fixture.complete).toHaveBeenCalledOnce();
      expect(fixture.prepare).not.toHaveBeenCalled();
      expect(fixture.release).toHaveBeenCalledOnce();
    } finally { proceed.resolve(); await fixture.close(); }
  },
);


it.each(['late-result', 'signal-rejection'] as const)(
  'preserves unknown refresh outcome without reviving a disconnected account (%s)', async settlement => {
    const fixture = await setup('oauth');
    const entered = deferred<AbortSignal>(), result = deferred<OAuthCredential>();
    const aborted = vi.fn();
    fixture.refresh.mockImplementation(async ({ signal }) => {
      signal.addEventListener('abort', aborted, { once: true });
      entered.resolve(signal);
      const credential = await result.promise;
      if (settlement === 'signal-rejection') signal.throwIfAborted();
      return credential;
    });
    try {
      await fixture.seed({ accessToken: 'expired', refreshToken: 'old-refresh', expiresAt: 1 });
      const authorization = fixture.host.createPort(fixture.execution).authorize(fixture.request());
      const rejected = expect(authorization).rejects.toMatchObject({ code: 'outcome-unknown' });
      const exchangeSignal = await entered.promise;
      expect((await fixture.store.read(fixture.account))?.payload.status).toBe('exchange-pending');
      await fixture.host.disconnect({ account: fixture.account, expectedRevision: 2, authContractVersion: '1' });
      expect(aborted).toHaveBeenCalledOnce();
      expect(exchangeSignal.reason).toMatchObject({ code: 'disconnected' });
      result.resolve({ accessToken: 'must-not-publish', refreshToken: 'must-not-publish-refresh' });
      await rejected;
      expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 3 });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'disconnected' });
      await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'disconnected' });
      expect(fixture.refresh).toHaveBeenCalledOnce();
      expect(fixture.complete).not.toHaveBeenCalled();
      expect(fixture.release).toHaveBeenCalledOnce();
    } finally { result.resolve({ accessToken: 'unused' }); await fixture.close(); }
  },
);

it('does not submit a refresh cancelled while publishing its pending record', async () => {
  const fixture = await setup('oauth');
  const pending = deferred<void>(), proceed = deferred<void>();
  try {
    await fixture.seed({ accessToken: 'expired', refreshToken: 'old-refresh', expiresAt: 1 });
    const commit = fixture.repo.commitCredential.bind(fixture.repo);
    vi.spyOn(fixture.repo, 'commitCredential').mockImplementation(async input => {
      const result = await commit(input);
      if (input.write.record?.revision === 2) {
        pending.resolve();
        await proceed.promise;
      }
      return result;
    });
    const authorization = fixture.host.createPort(fixture.execution).authorize(fixture.request());
    const rejected = expect(authorization).rejects.toMatchObject({ code: 'not-submitted' });
    await pending.promise;
    await fixture.host.disconnect({ account: fixture.account, expectedRevision: 2, authContractVersion: '1' });
    proceed.resolve();
    await rejected;
    expect(fixture.refresh).not.toHaveBeenCalled();
    expect(fixture.complete).not.toHaveBeenCalled();
    expect(fixture.release).toHaveBeenCalledOnce();
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 3 });
  } finally { proceed.resolve(); await fixture.close(); }
});

it('keeps read-only preparation cancellation separate from exchange outcome uncertainty', async () => {
  const fixture = await setup('oauth');
  const entered = deferred<AbortSignal>(), result = deferred<OAuthCredential>();
  const aborted = vi.fn();
  const credential = { accessToken: 'existing', refreshToken: 'existing-refresh', preparation: { status: 'required' as const } };
  fixture.prepare.mockImplementation(async ({ signal }) => {
    signal.addEventListener('abort', aborted, { once: true });
    entered.resolve(signal);
    return result.promise;
  });
  try {
    await fixture.seed(credential);
    const preparation = fixture.host.prepareLogin({ account: fixture.account, expectedRevision: 1, signal: new AbortController().signal });
    const rejected = expect(preparation).rejects.toMatchObject({ code: 'disconnected' });
    const preparationSignal = await entered.promise;
    await fixture.host.disconnect({ account: fixture.account, expectedRevision: 1, authContractVersion: '1' });
    expect(aborted).toHaveBeenCalledOnce();
    expect(preparationSignal.reason).toMatchObject({ code: 'disconnected' });
    result.resolve({ ...credential, preparation: { status: 'ready' } });
    await rejected;
    expect(await fixture.host.status(fixture.account)).toEqual({ status: 'disconnected', revision: 2 });
    expect(fixture.prepare).toHaveBeenCalledOnce();
    expect(fixture.complete).not.toHaveBeenCalled();
    expect(fixture.refresh).not.toHaveBeenCalled();
    expect(fixture.release).toHaveBeenCalledOnce();
  } finally { result.resolve(credential); await fixture.close(); }
});

describe('legacy sha256 material fingerprint migration', () => {
  // Fixed fingerprints exactly as the pre-1.1.29 algorithm (hex sha256) stored them for these synthetic test keys.
  // Precomputed so the test never hashes material itself; the migration is the only place the legacy form is computed.
  const legacyFingerprints: Readonly<Record<string, string>> = {
    'synthetic-literal-key': '2b12ef822c809b04106c1094adb875e633e9b8959cad8fc077465535de22ee73',
    'environment-key-one': 'fa19fcf13a855516a58b6c33c1064541c78012cf03b94762f85e6edb1dda6906',
    'previous-environment-key': 'd61b8619e5cd01da85a391f1f737df98a6339988a7c2f23ffbd2ef55a7466ca1',
  };
  const legacyFingerprint = (value: string) => {
    const fingerprint = legacyFingerprints[value];
    if (!fingerprint) throw new Error('No precomputed legacy fingerprint for this synthetic key');
    return fingerprint;
  };
  async function seedApiKey(fixture: Awaited<ReturnType<typeof setup>>, payload: CredentialPayload) {
    const record = await fixture.store.seal({ account: fixture.account, revision: 1, authContractVersion: '1', payload });
    expect(await fixture.repo.commitCredential({ rootId: '/root', write: { accountId: fixture.account.id, expectedRevision: 0,
      expectedIncarnation: fixture.account.incarnation, record } })).toEqual({ status: 'committed' });
  }

  it('rewrites a ready literal key from sha256 to the current fingerprint and keeps it ready', async () => {
    const fixture = await setup('api-key');
    try {
      await seedApiKey(fixture, { status: 'ready', method: 'api-key', key: 'synthetic-literal-key', materialFingerprint: legacyFingerprint('synthetic-literal-key') });
      expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'synthetic-literal-key', revision: '2' });
      const stored = await fixture.store.read(fixture.account);
      expect(stored?.payload).toMatchObject({ status: 'ready', key: 'synthetic-literal-key', materialFingerprint: credentialMaterialFingerprint('synthetic-literal-key') });
      expect(fixture.resolveSource).not.toHaveBeenCalled();
    } finally { await fixture.close(); }
  });

  it('migrates a ready environment key before authorization instead of flipping it to reauthorize', async () => {
    const fixture = await setup('api-key', 'env://SYNTHETIC_API_KEY');
    try {
      await seedApiKey(fixture, { status: 'ready', method: 'api-key', key: fixture.environment.key, materialFingerprint: legacyFingerprint(fixture.environment.key) });
      expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'ready', key: 'environment-key-one',
        materialFingerprint: credentialMaterialFingerprint('environment-key-one') });
      // Migration runs once per process; a later authorization does not rewrite again.
      const revision = (await fixture.store.read(fixture.account))?.record.revision;
      await fixture.host.createPort(fixture.execution).authorize(fixture.request());
      expect((await fixture.store.read(fixture.account))?.record.revision).toBe(revision);
    } finally { await fixture.close(); }
  });

  it('leaves an already current fingerprint untouched', async () => {
    const fixture = await setup('api-key', 'env://SYNTHETIC_API_KEY');
    try {
      await seedApiKey(fixture, { status: 'ready', method: 'api-key', key: fixture.environment.key, materialFingerprint: credentialMaterialFingerprint(fixture.environment.key) });
      expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one', revision: '1' });
      expect((await fixture.store.read(fixture.account))?.record.revision).toBe(1);
    } finally { await fixture.close(); }
  });

  it('still treats a real environment key change as identity-change after migrating the old fingerprint', async () => {
    const fixture = await setup('api-key', 'env://SYNTHETIC_API_KEY');
    try {
      await seedApiKey(fixture, { status: 'ready', method: 'api-key', key: 'environment-key-one', materialFingerprint: legacyFingerprint('environment-key-one') });
      fixture.environment.key = 'rotated-environment-key';
      await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'identity-change' });
      const stored = await fixture.store.read(fixture.account);
      expect(stored?.payload).toMatchObject({ status: 'reauthorize', materialFingerprint: credentialMaterialFingerprint('environment-key-one') });
      expect(stored?.payload).not.toHaveProperty('key');
    } finally { await fixture.close(); }
  });

  it('restores a row locked only by the algorithm change when the same environment key is still present', async () => {
    const fixture = await setup('api-key', 'env://SYNTHETIC_API_KEY');
    try {
      // Exactly what the 1.1.29 identity-change path persisted: no key, legacy fingerprint retained.
      await seedApiKey(fixture, { status: 'reauthorize', method: 'api-key', identityEstablished: true, materialFingerprint: legacyFingerprint(fixture.environment.key) });
      expect(await fixture.host.createPort(fixture.execution).authorize(fixture.request())).toMatchObject({ token: 'environment-key-one' });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'ready', key: 'environment-key-one',
        materialFingerprint: credentialMaterialFingerprint('environment-key-one') });
    } finally { await fixture.close(); }
  });

  it('keeps a reauthorize row locked when the environment key really rotated', async () => {
    const fixture = await setup('api-key', 'env://SYNTHETIC_API_KEY');
    try {
      await seedApiKey(fixture, { status: 'reauthorize', method: 'api-key', identityEstablished: true, materialFingerprint: legacyFingerprint('previous-environment-key') });
      await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'reauthorize' });
      expect((await fixture.store.read(fixture.account))?.payload).toMatchObject({ status: 'reauthorize', materialFingerprint: legacyFingerprint('previous-environment-key') });
      expect((await fixture.store.read(fixture.account))?.record.revision).toBe(1);
    } finally { await fixture.close(); }
  });

  it('does not restore a reauthorize literal key, whose secret is no longer available', async () => {
    const fixture = await setup('api-key');
    try {
      await seedApiKey(fixture, { status: 'reauthorize', method: 'api-key', identityEstablished: true, materialFingerprint: legacyFingerprint('synthetic-literal-key') });
      await expect(fixture.host.createPort(fixture.execution).authorize(fixture.request())).rejects.toMatchObject({ code: 'reauthorize' });
      expect(fixture.resolveSource).not.toHaveBeenCalled();
    } finally { await fixture.close(); }
  });
});

it('charges requests that a disconnect or shutdown cuts off, but not those refused afterwards', async () => {
  for (const cut of ['disconnect', 'close'] as const) {
    const fixture = await setup('api-key');
    try {
      const sent = deferred<void>();
      const fetch = fixture.host.bindFetch(fixture.account, (async (_, init) => new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        sent.resolve();
      })) as typeof globalThis.fetch);
      const failure = fetch('https://example.test').catch(error => error);
      await sent.promise;
      if (cut === 'disconnect') await fixture.host.disconnect({ account: fixture.account, expectedRevision: 0, authContractVersion: '1' });
      else await fixture.host.close();
      const signal = new AbortController().signal, error = await failure;
      expect(error).toBeInstanceOf(InferenceAuthenticationError);
      expect(failureOutcome(error, signal)).toEqual({ kind: 'interrupted' });
      expect(failureOutcome(await fetch('https://example.test').catch(error => error), signal)).toEqual({ kind: 'rejected' });
      const refused = await fixture.host.createPort(fixture.execution).authorize(fixture.request()).catch(error => error);
      expect(failureOutcome(refused, signal)).toEqual({ kind: 'rejected' });
    } finally { await fixture.close(); }
  }
});

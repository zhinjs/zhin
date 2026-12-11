import { createHmac, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  databaseHostToken,
  PluginConsoleRpcError,
  SnapshotStore,
  childPluginId,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type CapabilityId,
  type DatabaseHost,
  type DatabaseHostModel,
  type PluginConsoleRpcCall,
  type PluginId,
  type PluginNodeSnapshot,
  type SnapshotState,
  type Token,
  type TokenId,
} from 'zhin.js';
import {
  AdapterIndex,
  AdapterManagementError,
  adapterFeatureId,
  defineAdapter,
  endpointEventGatewayToken,
  type AdapterConsoleResources,
  type EndpointDesiredRecord,
  type EndpointDesiredRepository,
  type EndpointDesiredSnapshot,
} from 'zhin.js/adapter';
import { GithubAdapter } from '../src/adapter.js';
import { createGithubConsoleRpc, type GithubWorkbenchResponse } from '../src/console.js';
import { githubConsoleSpec } from '../src/console-spec.js';
import { GithubEndpoint } from '../src/endpoint.js';
import { GhClient } from '../src/gh-client.js';
import { defineGithubOauthUsersTable } from '../src/oauth-users.js';
import { resolveGithubConfig } from '../src/protocol.js';
import { handleGithubWebhookRequest } from '../src/webhook.js';
import { scanManagedWorkspaces } from '../src/workspace-manager.js';

const { privateKey: TEST_RSA_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

const cleanupCallbacks: Array<() => Promise<void>> = [];
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const close of cleanupCallbacks.splice(0).reverse()) {
    await close();
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

class InMemoryEndpointRepository implements EndpointDesiredRepository {
  readonly state = new Map<CapabilityId, EndpointDesiredSnapshot>();

  async load(id: CapabilityId): Promise<EndpointDesiredSnapshot | undefined> {
    return structuredClone(this.state.get(id));
  }

  async compareAndSet(
    id: CapabilityId,
    expected: number | null,
    endpoints: readonly EndpointDesiredRecord[],
    commitId?: string,
  ): Promise<EndpointDesiredSnapshot> {
    if ((this.state.get(id)?.revision ?? null) !== expected) {
      throw new AdapterManagementError('conflict', 'synthetic revision conflict');
    }
    const next = structuredClone({ revision: (expected ?? 0) + 1, endpoints, commitId });
    this.state.set(id, next);
    return next;
  }
}

function createMemoryDatabaseHost(initial: {
  subscriptions?: Array<Record<string, unknown>>;
  oauthUsers?: Array<Record<string, unknown>>;
  started?: boolean;
} = {}): DatabaseHost {
  const tables = new Map<string, Array<Record<string, unknown>>>([
    ['github_subscriptions', (initial.subscriptions ?? []).map((row) => ({ ...row }))],
    ['github_oauth_users', (initial.oauthUsers ?? []).map((row) => ({ ...row }))],
  ]);
  const models = new Map<string, DatabaseHostModel>();
  const started = initial.started ?? true;

  const ensureModel = (name: string): DatabaseHostModel => {
    let model = models.get(name);
    if (model) return model;
    if (!tables.has(name)) tables.set(name, []);
    model = {
      async insert(row) {
        tables.get(name)!.push({ ...row });
        return row;
      },
      select() {
        const list = () => tables.get(name)!.map((row) => ({ ...row }));
        const promise = Promise.resolve().then(list);
        return {
          where(query: Record<string, unknown>) {
            return Promise.resolve(
              list().filter((row) =>
                Object.entries(query).every(([k, v]) => row[k] === v),
              ),
            );
          },
          then: promise.then.bind(promise),
        };
      },
      update(values: Record<string, unknown>) {
        return {
          async where(query: Record<string, unknown>) {
            const rows = tables.get(name)!;
            for (let i = 0; i < rows.length; i += 1) {
              const row = rows[i]!;
              if (Object.entries(query).every(([k, v]) => row[k] === v)) {
                rows[i] = { ...row, ...values };
              }
            }
          },
        };
      },
      delete() {
        return {
          async where(query: Record<string, unknown>) {
            const rows = tables.get(name)!;
            tables.set(
              name,
              rows.filter((row) => !Object.entries(query).every(([k, v]) => row[k] === v)),
            );
          },
        };
      },
    };
    models.set(name, model);
    return model;
  };

  return {
    dialect: 'memory',
    get started() {
      return started;
    },
    define(name) {
      ensureModel(name);
    },
    tables() {
      return [...models.keys()];
    },
    models: {
      get(name: string) {
        return models.get(name);
      },
      has(name: string) {
        return models.has(name);
      },
      keys() {
        return models.keys();
      },
    },
    async start() {},
    async stop() {},
    getRawDatabase() {
      return undefined;
    },
  } as unknown as DatabaseHost;
}

function createResources(db?: DatabaseHost): AdapterConsoleResources {
  const map = new Map<TokenId, unknown>();
  if (db) {
    defineGithubOauthUsersTable(db);
    db.define('github_subscriptions', {});
    map.set(databaseHostToken.id, db);
  }
  return {
    has<T>(token: Token<T>) {
      return map.has(token.id);
    },
    use<T>(token: Token<T>) {
      return map.get(token.id) as T;
    },
  };
}

class TestGithubAdapter extends GithubAdapter {
  constructor(private readonly customFactory?: (config: ReturnType<typeof resolveGithubConfig>) => GithubEndpoint) {
    super();
  }

  protected override createEndpoint(
    rawConfig: Parameters<GithubAdapter['createEndpoint']>[0],
    context: Parameters<GithubAdapter['createEndpoint']>[1],
  ): GithubEndpoint {
    if (this.customFactory) {
      const resolved = resolveGithubConfig(rawConfig);
      return this.customFactory(resolved);
    }
    return super.createEndpoint(rawConfig, context);
  }
}

async function createGithubRuntimeFixture(options: {
  config?: Record<string, unknown>;
  db?: DatabaseHost;
  endpointFactory?: (config: ReturnType<typeof resolveGithubConfig>) => GithubEndpoint;
} = {}) {
  const root = rootPluginId();
  const owner = childPluginId(root, 'github');
  const source = options.config ?? { endpoints: [] };
  const repository = new InMemoryEndpointRepository();
  const adapter = new TestGithubAdapter(options.endpointFactory);
  const slot = createCapabilitySlot({
    owner,
    feature: adapterFeatureId,
    localName: 'github',
    source: '/fixture/adapters/github/index.ts',
    definition: defineAdapter({
      capabilities: ['inbound', 'outbound'],
      createAdapter: () => adapter,
    }),
  });
  repository.state.set(slot.id, { revision: 1, endpoints: [] });

  const state: SnapshotState = {
    root,
    tree: new Map<PluginId, PluginNodeSnapshot>([
      [root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [owner] }],
      [owner, { id: owner, parent: root, instanceKey: String(owner), packageName: '@zhin.js/adapter-github', packageRoot: '/fixture/github', children: [] }],
    ]),
    config: new Map([[owner, source]]),
    capabilities: new Map([[slot.id, slot]]),
    projections: new Map(),
    resources: new Map([
      [
        owner,
        new Map<TokenId, unknown>([
          [
            endpointEventGatewayToken.id,
            {
              async run<T>(receive: (receipt: unknown) => T | Promise<T>) {
                return receive({
                  receive: async () => undefined,
                  platform: async () => undefined,
                });
              },
              receive: async () => undefined,
            },
          ],
        ]),
      ],
    ]),
  };

  const index = await AdapterIndex.create(
    [slot],
    createSnapshotView(0, state),
    new AbortController().signal,
    { repository },
  );
  await index.activate(new AbortController().signal);
  const store = new SnapshotStore({ ...state, projections: new Map([[adapterFeatureId, index]]) });
  cleanupCallbacks.push(() => store.close(), () => index.stop());

  const rpc = createGithubConsoleRpc(createResources(options.db), () => source);
  const call = (): PluginConsoleRpcCall => ({
    signal: new AbortController().signal,
    runtime: {
      owner,
      generation: 0,
      operator: true,
      project: () => index.forOwner(owner),
    },
  });

  return { owner, adapter, repository, index, rpc, call };
}

function mockGithubApiFetch() {
  return vi.fn(async (input: string | URL) => {
    const url = String(input);
    const rateHeaders = new Headers({
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4987',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800),
      'x-ratelimit-resource': 'core',
    });

    if (url.endsWith('/app')) {
      return new Response(
        JSON.stringify({ name: 'Zhin GitHub Bot', slug: 'zhin-github-bot', client_id: 'Iv1.test123' }),
        { status: 200, headers: rateHeaders },
      );
    }
    if (url.endsWith('/app/installations')) {
      return new Response(
        JSON.stringify([
          { id: 1001, account: { login: 'zhinjs', type: 'Organization' }, target_type: 'Organization' },
        ]),
        { status: 200, headers: rateHeaders },
      );
    }
    if (url.includes('/app/installations/1001/access_tokens')) {
      return new Response(
        JSON.stringify({
          token: 'ghs_installation_secret_token_do_not_expose',
          expires_at: new Date(Date.now() + 50 * 60_000).toISOString(),
        }),
        { status: 201, headers: rateHeaders },
      );
    }
    if (url.includes('/installation/repositories')) {
      return new Response(
        JSON.stringify({
          repositories: [
            { full_name: 'zhinjs/zhin', private: false, default_branch: 'main' },
            { full_name: 'zhinjs/console', private: true, default_branch: 'develop' },
          ],
        }),
        { status: 200, headers: rateHeaders },
      );
    }
    if (url.includes('/users/zhin-github-bot%5Bbot%5D')) {
      return new Response(JSON.stringify({ id: 9001 }), { status: 200, headers: rateHeaders });
    }
    if (url.endsWith('/rate_limit')) {
      return new Response(
        JSON.stringify({
          resources: {
            core: { limit: 5000, remaining: 4987, reset: Math.floor(Date.now() / 1000) + 1800 },
          },
        }),
        { status: 200, headers: rateHeaders },
      );
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: rateHeaders });
  });
}

describe('githubConsoleSpec & protocol field completeness', () => {
  it('declares all 8 GitHub configuration fields with zh-CN and en localization', () => {
    const keys = githubConsoleSpec.fields.map((field) => field.key);
    expect(keys).toEqual([
      'app_id',
      'private_key',
      'host',
      'webhook_secret',
      'webhook_path',
      'bot_login',
      'auto_reply_repos',
      'workspace_root',
    ]);
    for (const field of githubConsoleSpec.fields) {
      expect(field.labelI18n?.['zh-CN']).toBeTruthy();
      expect(field.labelI18n?.en).toBeTruthy();
      expect(field.descriptionI18n?.['zh-CN']).toBeTruthy();
      expect(field.descriptionI18n?.en).toBeTruthy();
      expect(field.placeholderI18n?.['zh-CN']).toBeTruthy();
      expect(field.placeholderI18n?.en).toBeTruthy();
      expect(field.groupI18n?.['zh-CN']).toBeTruthy();
      expect(field.groupI18n?.en).toBeTruthy();
    }
  });

  it('normalizes comma-separated auto_reply_repos strings from console forms alongside arrays', () => {
    const resolvedFromString = resolveGithubConfig({
      id: 'gh-main',
      app_id: '12345',
      private_key: TEST_RSA_PRIVATE_KEY,
      host: '  github.internal.org  ',
      webhook_path: 'custom/hook',
      auto_reply_repos: ' zhinjs/zhin , zhinjs/console\norg/repo ',
      workspace_root: '  /tmp/ws  ',
    });
    expect(resolvedFromString.host).toBe('github.internal.org');
    expect(resolvedFromString.webhookPath).toBe('/custom/hook');
    expect(resolvedFromString.autoReplyRepos).toEqual(['zhinjs/zhin', 'zhinjs/console', 'org/repo']);
    expect(resolvedFromString.workspaceRoot).toBe('/tmp/ws');
  });
});

describe('github Console RPC compatibility & operations workbench', () => {
  it('preserves standard adapter CRUD RPCs alongside github workbench queries and actions', async () => {
    const db = createMemoryDatabaseHost();
    const fixture = await createGithubRuntimeFixture({ db });

    const expectedMethods = [
      'status',
      'endpoint-drift',
      'workbench',
      'endpoint-add',
      'endpoint-update',
      'endpoint-start',
      'endpoint-stop',
      'endpoint-remove',
      'endpoint-replace',
      'endpoint-import',
      'endpoint-writeback',
      'verify-app',
      'sync-installations',
      'subscription-add',
      'subscription-remove',
      'oauth-unbind',
    ];
    for (const name of expectedMethods) {
      expect(fixture.rpc.methods.has(name)).toBe(true);
    }

    expect(fixture.rpc.methods.get('workbench')!.readOnly).toBe(true);
    expect(fixture.rpc.methods.get('workbench')!.requiredPermissions).toEqual(['github:read']);
    expect(fixture.rpc.methods.get('sync-installations')!.readOnly).toBe(false);
    expect(fixture.rpc.methods.get('sync-installations')!.requiredPermissions).toEqual(['github:write']);

    const call = fixture.call();
    await fixture.rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'gh-prod',
        expectedGeneration: 0,
        expectedRevision: 1,
        values: {
          app_id: '777',
          private_key: TEST_RSA_PRIVATE_KEY,
          webhook_secret: 'whsec_test_secret_12345',
          webhook_path: '/webhooks/github-prod',
          auto_reply_repos: 'zhinjs/zhin',
        },
      },
      call,
    );

    const status = await fixture.rpc.methods.get('status')!.handler({}, call) as Record<string, unknown>;
    const configured = status.configured as Array<{ id: string; values: Record<string, string> }>;
    expect(configured).toHaveLength(1);
    expect(configured[0]!.id).toBe('gh-prod');
    expect(configured[0]!.values.private_key).toBe('••••••');
    expect(configured[0]!.values.webhook_secret).toBe('••••••');
    expect(configured[0]!.values.webhook_path).toBe('/webhooks/github-prod');
    expect(JSON.stringify(status)).not.toContain('BEGIN RSA PRIVATE KEY');
    expect(JSON.stringify(status)).not.toContain('whsec_test_secret_12345');
  });

  it('verifies draft App credentials via verify-app without leaking PEM or tokens', async () => {
    vi.stubGlobal('fetch', mockGithubApiFetch());
    const fixture = await createGithubRuntimeFixture();

    const result = await fixture.rpc.methods.get('verify-app')!.handler(
      {
        app_id: '42',
        private_key: TEST_RSA_PRIVATE_KEY,
      },
      fixture.call(),
    ) as {
      ok: boolean;
      appSlug?: string;
      botLogin?: string;
      installations: Array<{ accountLogin: string; repoCount: number; repos: Array<{ fullName: string }> }>;
      rateLimit: { remaining: number; limit: number } | null;
    };

    expect(result.ok).toBe(true);
    expect(result.appSlug).toBe('zhin-github-bot');
    expect(result.botLogin).toBe('zhin-github-bot[bot]');
    expect(result.installations).toHaveLength(1);
    expect(result.installations[0]!.accountLogin).toBe('zhinjs');
    expect(result.installations[0]!.repos.map((r) => r.fullName)).toEqual([
      'zhinjs/zhin',
      'zhinjs/console',
    ]);
    expect(result.rateLimit).toMatchObject({ remaining: 4987, limit: 5000 });
    expect(JSON.stringify(result)).not.toContain('ghs_installation_secret_token_do_not_expose');
    expect(JSON.stringify(result)).not.toContain('BEGIN RSA PRIVATE KEY');
  });

  it('syncs installations and surfaces them in workbench alongside webhook diagnostics and workspaces', async () => {
    vi.stubGlobal('fetch', mockGithubApiFetch());
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-gh-ws-'));
    tempDirs.push(wsRoot);
    const repoGitDir = path.join(wsRoot, 'zhinjs', 'zhin', '.git');
    fs.mkdirSync(repoGitDir, { recursive: true });
    fs.writeFileSync(path.join(repoGitDir, 'HEAD'), 'ref: refs/heads/feat/workbench\n');

    expect(scanManagedWorkspaces(wsRoot)).toEqual([
      expect.objectContaining({
        repo: 'zhinjs/zhin',
        branch: 'feat/workbench',
      }),
    ]);

    const fixture = await createGithubRuntimeFixture({
      config: { workspace_root: wsRoot, endpoints: [] },
      endpointFactory: (cfg) => new GithubEndpoint({ id: 'github:gh-sync' as CapabilityId, config: cfg }),
    });
    const call = fixture.call();

    const addResult = await fixture.rpc.methods.get('endpoint-add')!.handler(
      {
        id: 'gh-sync',
        expectedGeneration: 0,
        expectedRevision: 1,
        values: {
          app_id: '888',
          private_key: TEST_RSA_PRIVATE_KEY,
          workspace_root: wsRoot,
          auto_reply_repos: 'zhinjs/zhin',
        },
      },
      call,
    ) as { runtime: { endpoints: Array<{ instanceId: string }> } };

    const instanceId = addResult.runtime.endpoints[0]!.instanceId;
    await fixture.rpc.methods.get('endpoint-start')!.handler(
      { instanceId, expectedGeneration: 0, expectedRevision: 2 },
      call,
    );
    await vi.waitFor(() => {
      const view = fixture.adapter.runtimeEntries()[0];
      expect(view?.started).toBe(true);
    });

    const syncRes = await fixture.rpc.methods.get('sync-installations')!.handler(
      { endpointId: 'gh-sync' },
      call,
    ) as { ok: boolean; syncedCount: number; endpoints: Array<{ id: string; installations: unknown[] }> };
    expect(syncRes.ok).toBe(true);
    expect(syncRes.syncedCount).toBe(1);
    expect(syncRes.endpoints[0]!.installations).toHaveLength(1);
    expect(JSON.stringify(syncRes)).not.toContain('ghs_installation_secret_token_do_not_expose');

    // Simulate inbound invalid + valid webhook deliveries directly against the running endpoint.
    const runningEndpoint = fixture.adapter.runtimeEntries()[0]!.endpoint as GithubEndpoint;
    const webhookHandler = {
      config: resolveGithubConfig({
        id: 'gh-sync',
        app_id: '888',
        private_key: TEST_RSA_PRIVATE_KEY,
        webhook_secret: 'wh-diag-secret',
        webhook_path: '/webhooks/github',
      }),
      admitPlatform: vi.fn(),
      admit: vi.fn(),
      recordWebhookEvent: runningEndpoint.recordWebhookEvent.bind(runningEndpoint),
    };
    const badRes = await handleGithubWebhookRequest(
      new Request('http://localhost/webhooks/github', {
        method: 'POST',
        headers: {
          'x-hub-signature-256': 'sha256=deadbeef',
          'x-github-event': 'push',
          'x-github-delivery': 'deliv-bad',
        },
        body: '{}',
      }),
      webhookHandler,
    );
    expect(badRes.status).toBe(401);

    const payload = JSON.stringify({
      action: 'created',
      repository: { full_name: 'zhinjs/zhin' },
      sender: { login: 'octocat' },
      issue: { number: 12 },
      comment: { id: 34, body: '@bot ping', user: { login: 'octocat' }, created_at: new Date().toISOString() },
    });
    const validSig = `sha256=${createHmac('sha256', 'wh-diag-secret').update(payload).digest('hex')}`;
    const okRes = await handleGithubWebhookRequest(
      new Request('http://localhost/webhooks/github', {
        method: 'POST',
        headers: {
          'x-hub-signature-256': validSig,
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'deliv-good',
        },
        body: payload,
      }),
      webhookHandler,
    );
    expect(okRes.status).toBe(200);
    await vi.waitFor(() => {
      expect(runningEndpoint.getWebhookDiagnostics().stats.total).toBe(2);
    });

    const wb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as GithubWorkbenchResponse;
    expect(wb.endpoints).toHaveLength(1);
    const epView = wb.endpoints[0]!;
    expect(epView.id).toBe('gh-sync');
    expect(epView.installations).toHaveLength(1);
    expect(epView.installations[0]!.tokenStatus).toBe('valid');
    expect(epView.rateLimit).toMatchObject({ limit: 5000, remaining: 4987 });
    expect(epView.webhook.stats.invalidSignature).toBe(1);
    expect(epView.webhook.stats.succeeded).toBe(1);
    expect(epView.webhook.recentEvents[0]!.repo).toBe('zhinjs/zhin');
    expect(epView.workspaces).toEqual([
      expect.objectContaining({ repo: 'zhinjs/zhin', branch: 'feat/workbench' }),
    ]);
  });

  it('manages github_subscriptions and unbinds github_oauth_users without leaking access_token', async () => {
    const db = createMemoryDatabaseHost({
      oauthUsers: [
        {
          id: 101,
          platform: 'icqq',
          platform_uid: '8596238',
          github_login: 'lc-cn',
          access_token: 'gho_sensitive_user_token_must_never_leak',
          created_at: 1_700_000_000_000,
        },
      ],
    });
    const fixture = await createGithubRuntimeFixture({ db });
    const call = fixture.call();

    // Verify workbench hides access_token from oauthUsers.
    const initialWb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as GithubWorkbenchResponse;
    expect(initialWb.databaseReady).toBe(true);
    expect(initialWb.oauthUsers).toEqual([
      {
        id: 101,
        platform: 'icqq',
        platform_uid: '8596238',
        github_login: 'lc-cn',
        created_at: 1_700_000_000_000,
      },
    ]);
    expect(JSON.stringify(initialWb)).not.toContain('gho_sensitive_user_token_must_never_leak');

    // Add subscription.
    const addRes = await fixture.rpc.methods.get('subscription-add')!.handler(
      {
        repo: 'zhinjs/zhin',
        events: ['push', 'pull_request'],
        adapter: 'icqq',
        endpoint: 'bot-main',
        target_type: 'group',
        target_id: '123456',
      },
      call,
    ) as { ok: boolean; updated: boolean; subscription: { id: number; events: string[] } };
    expect(addRes.ok).toBe(true);
    expect(addRes.updated).toBe(false);
    expect(addRes.subscription.events).toEqual(['push', 'pull_request']);

    // Upsert same target updates events in place.
    const updateRes = await fixture.rpc.methods.get('subscription-add')!.handler(
      {
        repo: 'zhinjs/zhin',
        events: 'issue, star',
        adapter: 'icqq',
        endpoint: 'bot-main',
        target_type: 'group',
        target_id: '123456',
      },
      call,
    ) as { ok: boolean; updated: boolean; subscription: { id: number; events: string[] } };
    expect(updateRes.updated).toBe(true);
    expect(updateRes.subscription.events).toEqual(['issue', 'star']);

    // Reject invalid repo or unsupported event names.
    await expect(
      fixture.rpc.methods.get('subscription-add')!.handler(
        {
          repo: '../escape',
          events: ['push'],
          adapter: 'icqq',
          endpoint: 'bot-main',
          target_id: '123456',
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    await expect(
      fixture.rpc.methods.get('subscription-add')!.handler(
        {
          repo: 'zhinjs/zhin',
          events: ['unknown_event'],
          adapter: 'icqq',
          endpoint: 'bot-main',
          target_id: '123456',
        },
        call,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    // Remove subscription.
    const removeRes = await fixture.rpc.methods.get('subscription-remove')!.handler(
      { id: addRes.subscription.id },
      call,
    ) as { ok: boolean };
    expect(removeRes.ok).toBe(true);

    await expect(
      fixture.rpc.methods.get('subscription-remove')!.handler({ id: addRes.subscription.id }, call),
    ).rejects.toMatchObject({ code: 'not_found' });

    // Unbind OAuth user.
    const unbindRes = await fixture.rpc.methods.get('oauth-unbind')!.handler(
      { id: 101 },
      call,
    ) as { ok: boolean; github_login: string };
    expect(unbindRes.ok).toBe(true);
    expect(unbindRes.github_login).toBe('lc-cn');
    expect(JSON.stringify(unbindRes)).not.toContain('gho_sensitive_user_token_must_never_leak');

    const finalWb = await fixture.rpc.methods.get('workbench')!.handler({}, call) as GithubWorkbenchResponse;
    expect(finalWb.subscriptions).toEqual([]);
    expect(finalWb.oauthUsers).toEqual([]);
  });

  it('safe-handles GhClient sync errors without leaking private keys', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: `Bad credentials ${TEST_RSA_PRIVATE_KEY}` }), { status: 401 })),
    );
    const client = new GhClient({
      appAuth: { appId: '99', privateKey: TEST_RSA_PRIVATE_KEY },
    });
    await expect(client.syncInstallations()).rejects.toThrow(/列出安装失败/);
    expect(client.lastSyncError).toBeTruthy();
    expect(client.lastSyncError).not.toContain('BEGIN RSA PRIVATE KEY');

    const fixture = await createGithubRuntimeFixture();
    await expect(
      fixture.rpc.methods.get('sync-installations')!.handler({}, fixture.call()),
    ).rejects.toBeInstanceOf(PluginConsoleRpcError);
  });
});

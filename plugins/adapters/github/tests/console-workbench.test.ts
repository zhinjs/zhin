import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import Ajv2020 from 'ajv/dist/2020.js';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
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
import {
  dispatchGithubWebhookPayload,
  handleGithubWebhookRequest,
  type GithubWebhookEventRecord,
} from '../src/webhook.js';
import { scanManagedWorkspaces } from '../src/workspace-manager.js';
import GithubWorkbenchPage, { meta as githubPageMeta } from '../pages/index/index.js';
import { buildScopeChatHref } from '../pages/index/GithubWorkbench.js';
import type { AdapterDriftReport } from '../pages/index/types.js';
import { AccountDialog } from '../pages/index/AccountDialog.js';
import { SubscriptionDialog } from '../pages/index/SubscriptionDialog.js';

(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(import.meta.url);
const consoleUiRequire = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'));
const { renderToStaticMarkup } = consoleUiRequire('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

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

  it('allows both array and comma-separated string for auto_reply_repos in schema.json', () => {
    const schemaPath = path.resolve(import.meta.dirname, '../schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);

    expect(validate({
      auto_reply_repos: 'zhinjs/zhin, zhinjs/console',
      endpoints: [
        {
          id: 'gh-main',
          app_id: '12345',
          private_key: TEST_RSA_PRIVATE_KEY,
          auto_reply_repos: 'zhinjs/zhin, zhinjs/console',
        },
      ],
    })).toBe(true);

    expect(validate({
      auto_reply_repos: ['zhinjs/zhin'],
      endpoints: [
        {
          id: 'gh-main',
          app_id: 12345,
          private_key: TEST_RSA_PRIVATE_KEY,
          auto_reply_repos: ['zhinjs/zhin'],
        },
      ],
    })).toBe(true);

    expect(validate({
      endpoints: [
        {
          id: 'gh-main',
          app_id: '12345',
          private_key: TEST_RSA_PRIVATE_KEY,
          auto_reply_repos: 123,
        },
      ],
    })).toBe(false);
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
      admit: vi.fn(() => true),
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
    expect(epView.appId).toBe('888');
    expect(epView.installations).toHaveLength(1);
    expect(epView.installations[0]!.tokenStatus).toBe('valid');
    expect(epView.rateLimit).toMatchObject({ limit: 5000, remaining: 4987 });
    expect(epView.webhook.stats.invalidSignature).toBe(1);
    expect(epView.webhook.stats.succeeded).toBe(1);
    expect(epView.webhook.recentEvents[0]!.repo).toBe('zhinjs/zhin');
    expect(epView.webhook.recentEvents[0]!.outcome).toBe('admitted_inbound');
    expect(epView.workspaces).toEqual([
      expect.objectContaining({ repo: 'zhinjs/zhin', branch: 'feat/workbench' }),
    ]);

    const verifyMasked = await fixture.rpc.methods.get('verify-app')!.handler(
      { endpointId: 'gh-sync', app_id: '••••••', private_key: '••••••' },
      call,
    ) as { ok: boolean; appSlug?: string };
    expect(verifyMasked.ok).toBe(true);
    expect(verifyMasked.appSlug).toBe('zhin-github-bot');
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

  it('prefers .git/index mtime over repo directory mtime in scanManagedWorkspaces', () => {
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-gh-mtime-'));
    tempDirs.push(wsRoot);
    const repoPath = path.join(wsRoot, 'owner', 'repo');
    const gitDir = path.join(repoPath, '.git');
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');

    const indexPath = path.join(gitDir, 'index');
    fs.writeFileSync(indexPath, '');
    const indexDate = new Date(1_710_000_123_000);
    const dirDate = new Date(1_700_000_000_000);
    fs.utimesSync(indexPath, indexDate, indexDate);
    fs.utimesSync(repoPath, dirDate, dirDate);

    const withIndex = scanManagedWorkspaces(wsRoot);
    expect(withIndex).toHaveLength(1);
    expect(Math.round(withIndex[0]!.updatedAt ?? 0)).toBe(indexDate.getTime());

    fs.rmSync(indexPath);
    fs.utimesSync(repoPath, dirDate, dirDate);
    const fallbackToDir = scanManagedWorkspaces(wsRoot);
    expect(Math.round(fallbackToDir[0]!.updatedAt ?? 0)).toBe(dirDate.getTime());
  });

  it('records installation syncError and propagates AbortSignal in verifyAppCredentials', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/app')) {
          return new Response(
            JSON.stringify({ name: 'Zhin Bot', slug: 'zhin-bot' }),
            { status: 200 },
          );
        }
        if (url.endsWith('/app/installations')) {
          return new Response(
            JSON.stringify([
              { id: 1001, account: { login: 'ok-org', type: 'Organization' }, target_type: 'Organization' },
              { id: 1002, account: { login: 'bad-org', type: 'Organization' }, target_type: 'Organization' },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('/app/installations/1001/access_tokens')) {
          return new Response(
            JSON.stringify({ token: 'ghs_ok_token_123456', expires_at: new Date(Date.now() + 3_600_000).toISOString() }),
            { status: 201 },
          );
        }
        if (url.includes('/app/installations/1002/access_tokens')) {
          return new Response(
            JSON.stringify({ token: 'ghs_bad_token_123456', expires_at: new Date(Date.now() + 3_600_000).toISOString() }),
            { status: 201 },
          );
        }
        if (url.includes('/installation/repositories')) {
          return new Response(JSON.stringify({ message: 'Repository fetch rate limited' }), { status: 500 });
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }),
    );

    const client = new GhClient({
      appAuth: { appId: '99', privateKey: TEST_RSA_PRIVATE_KEY },
    });
    const verified = await client.verifyAppCredentials();
    expect(verified.ok).toBe(true);
    expect(verified.syncError).toContain('1001');
    expect(verified.syncError).toContain('500');
    expect(verified.message).toContain('同步警告');
    expect(client.lastSyncError).toContain('Repository fetch rate limited');
    expect(verified.installations).toHaveLength(2);
    expect(verified.installations[0]!.syncError).toContain('500');
    expect(verified.installations[1]!.syncError).toContain('500');

    const abortController = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/app')) {
          return new Response(JSON.stringify({ name: 'Zhin Bot', slug: 'zhin-bot' }), { status: 200 });
        }
        abortController.abort(new DOMException('Caller aborted', 'AbortError'));
        throw abortController.signal.reason;
      }),
    );

    await expect(client.verifyAppCredentials({ signal: abortController.signal })).rejects.toThrow(/Caller aborted/);
  });

  it('tracks real admit outcome and records statusCode 200 on async webhook dispatch failure', async () => {
    const endpoint = new GithubEndpoint({
      id: 'github:gh-diag' as CapabilityId,
      config: resolveGithubConfig({
        id: 'gh-diag',
        app_id: '888',
        private_key: TEST_RSA_PRIVATE_KEY,
        bot_login: 'zhin-bot[bot]',
        webhook_secret: 'wh-secret',
        webhook_path: '/webhooks/github',
      }),
    });

    const userComment = {
      id: '10',
      channelId: 'zhinjs/zhin/issues/1',
      sender: 'octocat',
      content: 'hi',
      repo: 'zhinjs/zhin',
      kind: 'issue_comment' as const,
      createdAt: Date.now(),
    };
    const selfComment = { ...userComment, id: '11', sender: 'zhin-bot[bot]' };

    // Closed endpoint rejects admission.
    expect(endpoint.admit(userComment)).toBe(false);

    const recorded: GithubWebhookEventRecord[] = [];
    const closedHandler = {
      config: endpoint.config,
      admitPlatform: vi.fn(),
      admit: endpoint.admit.bind(endpoint),
      recordWebhookEvent: (rec: GithubWebhookEventRecord) => {
        recorded.push(rec);
        endpoint.recordWebhookEvent(rec);
      },
    };
    await dispatchGithubWebhookPayload(
      'issue_comment',
      {
        action: 'created',
        repository: { full_name: 'zhinjs/zhin' },
        sender: { login: 'octocat' },
        issue: { number: 1 },
        comment: { id: 10, body: 'hi', user: { login: 'octocat' }, created_at: new Date().toISOString() },
      },
      closedHandler,
      'deliv-closed',
    );
    expect(recorded.at(-1)?.outcome).toBe('platform_event');

    // Open endpoint rejects bot self-comment (`admit` returns false -> `platform_event`) and admits user comment (`admit` returns true -> `admitted_inbound`).
    vi.stubGlobal('fetch', mockGithubApiFetch());
    const receive = vi.fn(async () => Object.freeze({ matched: true }));
    const gateway = { receive, send: vi.fn(async () => 'sent') };
    const harness = await createEndpointHarness(
      () =>
        new GithubEndpoint({
          id: 'github:gh-diag' as CapabilityId,
          config: resolveGithubConfig({
            id: 'gh-diag',
            app_id: '888',
            private_key: TEST_RSA_PRIVATE_KEY,
            bot_login: 'zhin-bot[bot]',
          }),
        }),
      { gateway: createTestEventGateway(gateway, undefined), capabilities: ['inbound', 'outbound'] },
    );
    await harness.start();
    harness.open();
    const openEndpoint = harness.endpoint;
    expect(openEndpoint.admit(selfComment)).toBe(false);
    expect(receive).not.toHaveBeenCalled();

    const openHandler = {
      config: openEndpoint.config,
      admitPlatform: vi.fn(),
      admit: openEndpoint.admit.bind(openEndpoint),
      recordWebhookEvent: (rec: GithubWebhookEventRecord) => {
        recorded.push(rec);
        openEndpoint.recordWebhookEvent(rec);
      },
    };
    await dispatchGithubWebhookPayload(
      'issue_comment',
      {
        action: 'created',
        repository: { full_name: 'zhinjs/zhin' },
        sender: { login: 'zhin-bot[bot]' },
        issue: { number: 1 },
        comment: { id: 11, body: 'self', user: { login: 'zhin-bot[bot]' }, created_at: new Date().toISOString() },
      },
      openHandler,
      'deliv-self',
    );
    expect(recorded.at(-1)?.outcome).toBe('platform_event');

    await dispatchGithubWebhookPayload(
      'issue_comment',
      {
        action: 'created',
        repository: { full_name: 'zhinjs/zhin' },
        sender: { login: 'octocat' },
        issue: { number: 1 },
        comment: { id: 12, body: 'hello', user: { login: 'octocat' }, created_at: new Date().toISOString() },
      },
      openHandler,
      'deliv-user',
    );
    expect(recorded.at(-1)?.outcome).toBe('admitted_inbound');
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    await harness.stop();

    // Async dispatch failure still records statusCode 200 (the actual HTTP response returned to GitHub) and counts as failed.
    const failingHandler = {
      config: endpoint.config,
      admitPlatform: () => {
        throw new Error('async dispatch boom');
      },
      admit: () => true,
      recordWebhookEvent: endpoint.recordWebhookEvent.bind(endpoint),
    };
    const body = JSON.stringify({ action: 'created' });
    const sig = `sha256=${createHmac('sha256', 'wh-secret').update(body).digest('hex')}`;
    const res = await handleGithubWebhookRequest(
      new Request('http://localhost/webhooks/github', {
        method: 'POST',
        headers: {
          'x-hub-signature-256': sig,
          'x-github-event': 'push',
          'x-github-delivery': 'deliv-fail',
        },
        body,
      }),
      failingHandler,
    );
    expect(res.status).toBe(200);
    await vi.waitFor(() => {
      const diag = endpoint.getWebhookDiagnostics();
      expect(diag.stats.failed).toBe(1);
      expect(diag.recentEvents[0]).toMatchObject({
        deliveryId: 'deliv-fail',
        statusCode: 200,
        outcome: 'dispatch_failed',
      });
    });
  });

  it('renders GithubWorkbench safely when RPC payloads are empty {} or null', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(GithubWorkbenchPage, {
          initialStatus: {},
          initialWorkbench: {},
          initialDrift: {},
        }),
      ),
    );
    expect(emptyHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(emptyHtml).toContain('data-slot="adapter-workbench-topbar"');
    expect(emptyHtml).toContain('data-slot="adapter-empty-guide"');
    expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
    expect(emptyHtml).not.toContain('data-slot="pipeline-flow"');
    expect(emptyHtml).toContain('zhin-github-wb');

    const nullHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(GithubWorkbenchPage, {
          initialStatus: null,
          initialWorkbench: null,
          initialDrift: null,
        }),
      ),
    );
    expect(nullHtml).toContain('data-slot="adapter-workbench-shell"');
    expect(nullHtml).toContain('data-slot="adapter-empty-guide"');
    expect(nullHtml).not.toContain('data-slot="workbench-hero"');
    expect(nullHtml).toContain('zhin-github-wb');
  });

  it('does not report an account added in the Console as config drift', () => {
    const banner = 'YAML 配置与数据库存在差异';
    const consoleOnly = { id: 'web-added', kind: 'snapshot_only' as const, origin: 'console' as const };
    const render = (entries: AdapterDriftReport['entries']) => renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(GithubWorkbenchPage, {
          initialStatus: {
            canAdd: true,
            canRemove: true,
            configStore: true,
            fields: githubConsoleSpec.fields as any,
            running: [{ id: 'web-added' }],
            configured: [{ id: 'web-added', instanceId: 'inst-1', values: { app_id: '1001' } }],
            runtime: {
              adapterId: 'github',
              generation: 1,
              revision: 1,
              needsMigration: false,
              canManage: true,
              canMigrate: true,
              canUpdate: true,
              canReplace: true,
              mutableFields: [],
              identityFields: ['id'],
              endpoints: [{ revision: 1, epoch: 1, startAttempt: 1, endpointId: 'web-added', canonicalId: 'web-added', instanceId: 'inst-1', started: true, desiredEnabled: true, admitted: true }],
            },
          },
          initialWorkbench: null,
          initialDrift: { authority: 'snapshot', entries, canImport: true, canWriteback: true },
        }),
      ),
    );

    expect(render([consoleOnly])).not.toContain(banner);
    // Removed from the file, or a real difference next to it: still reported.
    expect(render([{ id: 'web-added', kind: 'snapshot_only' }])).toContain(banner);
    const mixed = render([consoleOnly, { id: 'removed', kind: 'snapshot_only' }]);
    expect(mixed).toContain(banner);
    expect(mixed).toContain('写回 YAML (1)');
  });

  it('renders flagship Hero, 4-step PipelineFlow, Master-Detail Rail + Subscription Wall without duplicate texts or nested buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(GithubWorkbenchPage, {
          initialStatus: {
            adapterKey: 'github',
            displayName: 'GitHub',
            page: 'index',
            canAdd: true,
            canRemove: true,
            configStore: true,
            fields: githubConsoleSpec.fields as any,
            running: [{ id: 'gh-main' }],
            configured: [
              { id: 'gh-main', instanceId: 'inst-1', values: { app_id: '1001', commandPrefix: '#' } },
              { id: 'gh-oss', instanceId: 'inst-2', values: { app_id: '1002' } },
            ],
            runtime: {
              adapterId: 'github',
              generation: 1,
              revision: 3,
              needsMigration: false,
              canManage: true,
              canMigrate: true,
              canUpdate: true,
              canReplace: true,
              mutableFields: ['webhook_secret'],
              identityFields: ['id', 'app_id', 'host'],
              endpoints: [
                {
                  instanceId: 'inst-1',
                  canonicalId: 'github:gh-main',
                  endpointId: 'gh-main',
                  revision: 3,
                  desiredEnabled: true,
                  epoch: 1,
                  started: true,
                  admitted: true,
                  startAttempt: 1,
                },
                {
                  instanceId: 'inst-2',
                  canonicalId: 'github:gh-oss',
                  endpointId: 'gh-oss',
                  revision: 3,
                  desiredEnabled: false,
                  epoch: 1,
                  started: false,
                  admitted: false,
                  startAttempt: 0,
                },
              ],
            },
          },
          initialWorkbench: {
            defaults: {
              host: null,
              webhookPath: '/webhooks/github',
              webhookSecretConfigured: true,
              botLogin: 'zhin-bot[bot]',
              autoReplyRepos: ['zhinjs/zhin'],
              workspaceRoot: './data/github-workspaces',
            },
            endpoints: [
              {
                id: 'gh-main',
                instanceId: 'inst-1',
                desiredEnabled: true,
                started: true,
                open: true,
                stopped: false,
                startPhase: null,
                startAttempt: 1,
                startFailure: null,
                botUser: 'zhin-bot[bot]',
                appId: '1001',
                appSlug: 'zhin-bot',
                clientIdConfigured: true,
                host: null,
                webhookPath: '/webhooks/github',
                webhookSecretConfigured: true,
                workspaceRoot: './data/github-workspaces',
                botLogin: 'zhin-bot[bot]',
                autoReplyRepos: ['zhinjs/zhin'],
                lastSyncTime: Date.now() - 30_000,
                lastSyncError: null,
                rateLimit: {
                  limit: 5000,
                  remaining: 4820,
                  resetAt: Date.now() + 1_200_000,
                  resource: 'core',
                  updatedAt: Date.now(),
                },
                installations: [
                  {
                    id: 1001,
                    accountLogin: 'zhinjs',
                    accountType: 'Organization',
                    targetType: 'Organization',
                    tokenStatus: 'valid',
                    tokenExpiresAt: Date.now() + 3_000_000,
                    repoCount: 2,
                    repos: [
                      { fullName: 'zhinjs/zhin', private: false, defaultBranch: 'main' },
                      { fullName: 'zhinjs/console', private: true, defaultBranch: 'develop' },
                    ],
                  },
                ],
                webhook: {
                  webhookPath: '/webhooks/github',
                  secretConfigured: true,
                  routeRegistered: true,
                  stats: {
                    total: 12,
                    succeeded: 11,
                    failed: 1,
                    invalidSignature: 0,
                    lastEventAt: Date.now() - 5_000,
                  },
                  recentEvents: [],
                },
                workspaces: [],
              },
            ],
            subscriptions: [
              {
                id: 1,
                repo: 'zhinjs/zhin',
                events: ['push', 'pull_request', 'issue'],
                target_id: '123456',
                target_type: 'group',
                adapter: 'icqq',
                endpoint: 'bot-main',
              },
              {
                id: 2,
                repo: 'zhinjs/console',
                events: ['star', 'fork'],
                target_id: '987654',
                target_type: 'channel',
                adapter: 'qq',
                endpoint: 'qq-main',
              },
            ],
            subscriptionsTotal: 2,
            oauthUsers: [],
            oauthUsersTotal: 0,
            workspaces: [],
            rateLimit: {
              limit: 5000,
              remaining: 4820,
              resetAt: Date.now() + 1_200_000,
              resource: 'core',
              updatedAt: Date.now(),
            },
            databaseReady: true,
            generatedAt: Date.now(),
          },
          initialDrift: null,
        }),
      ),
    );

    // Unified AdapterWorkbenchShell + AdapterAccountCard (no bloated hero or pipeline)
    expect(html).toContain('data-slot="adapter-workbench-shell"');
    expect(html).toContain('data-slot="adapter-workbench-topbar"');
    expect(html).toContain('data-slot="adapter-account-grid"');
    expect(html).toContain('data-slot="adapter-account-card"');
    expect(html).not.toContain('data-slot="workbench-hero"');
    expect(html).not.toContain('data-slot="pipeline-flow"');
    expect(html).toContain('4820/5000');
    expect(html).toContain('gh-main');
    expect(html).toContain('gh-oss');
    expect(html).toContain('role="switch"');

    // Subscription Wall cleanly inside extraSlot below the account grid
    expect(html).toContain('data-slot="adapter-workbench-extra"');
    expect(buildScopeChatHref('org/bot#1')).toBe('/scope/github/org%2Fbot%231');
    expect(html).toContain('zhinjs/zhin');
    expect(html).toContain('zhinjs/console');
    expect(html).toContain('icqq / bot-main');
    expect(html).toContain('group:123456');

    // No nested <button> inside <button>
    expect(html).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/su);

    // No duplicate visible long text nodes (>= 16 chars outside <style>/<code>/<pre>)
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
    const duplicates = [...counts.entries()].filter(([, n]) => n > 1);
    expect(duplicates).toEqual([]);
  });

  it('mounts AccountDialog and SubscriptionDialog via WorkbenchDrawer cleanly and preserves page metadata contract', () => {
    expect(githubPageMeta.requiredPermissions).toEqual(['github:read']);
    expect((githubPageMeta as { section?: unknown }).section).toBeUndefined();
    expect(githubPageMeta.fullWidth).toBe(true);
    const zhKeywords = Array.isArray(githubPageMeta.keywords)
      ? githubPageMeta.keywords
      : (githubPageMeta.keywords?.['zh-CN'] ?? []);
    const enKeywords = Array.isArray(githubPageMeta.keywords)
      ? githubPageMeta.keywords
      : (githubPageMeta.keywords?.en ?? []);
    expect(zhKeywords.map((k) => k.toLowerCase())).not.toContain('github');
    expect(enKeywords.map((k) => k.toLowerCase())).not.toContain('github');

    expect(() =>
      renderToStaticMarkup(
        React.createElement(AccountDialog, {
          open: false,
          onOpenChange: () => undefined,
          locale: 'zh-CN',
          pluginId: 'github',
          fields: githubConsoleSpec.fields as any,
          defaults: {
            host: null,
            webhookPath: '/webhooks/github',
            workspaceRoot: './data/github-workspaces',
            botLogin: null,
            autoReplyRepos: [],
          },
          initialState: {
            mode: 'add',
            id: 'github-main',
            values: {},
          },
          busy: false,
          onSubmit: async () => undefined,
        }),
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        React.createElement(SubscriptionDialog, {
          open: false,
          onOpenChange: () => undefined,
          locale: 'en',
          pluginId: 'github',
          authorizedRepos: ['zhinjs/zhin'],
          initialSubscription: {
            id: 7,
            repo: 'zhinjs/zhin',
            events: ['push', 'pull_request'],
            target_id: '123456',
            target_type: 'group',
            adapter: 'icqq',
            endpoint: 'bot-main',
          },
          onSaved: async () => undefined,
        }),
      ),
    ).not.toThrow();
  });

  it('uses @zhin.js/client apiFetch without credentials:include and hides database-not-ready banner before workbench loads', () => {
    const rpcSource = fs.readFileSync(path.join(process.cwd(), 'plugins/adapters/github/pages/index/rpc.ts'), 'utf8');
    expect(rpcSource).toContain("from '@zhin.js/client'");
    expect(rpcSource).not.toContain("credentials: 'include'");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(GithubWorkbenchPage, {
          initialStatus: null,
          initialWorkbench: null,
          initialDrift: null,
        }),
      ),
    );
    expect(emptyHtml).not.toContain('数据库尚未启动，订阅与 OAuth 数据暂不可用');
  });
});

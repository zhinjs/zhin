/**
 * GitHub Console RPC：运行状态、endpoint 增删（保留标准 `createAdapterConsoleRpc` 全部能力），
 * 并提供 GitHub App 专属运维工作台查询与动作：
 * - `workbench` (只读查询): Endpoints、App Installations & 授权仓库、Webhook 诊断与 Rate Limit、
 *   跨群仓库订阅 (`github_subscriptions`)、OAuth 绑定 (`github_oauth_users`)、工作区克隆概览。
 * - `verify-app`: 验证 App ID + Private Key（支持草稿凭据或已保存账号）并尝试发现 Installations。
 * - `sync-installations`: 手动刷新指定或全部运行中 Endpoint 的 Installations、仓库清单与 Rate Limit。
 * - `subscription-add` / `subscription-remove`: 增删改跨群仓库订阅 (`github_subscriptions`)。
 * - `oauth-unbind`: 解绑 `github_oauth_users` 中的 OAuth 账号。
 */
import {
  createAdapterConsoleRpc,
  ownedConsoleAdapter,
  type AdapterConsoleResources,
  type AdapterInstance,
  type EndpointChildView,
} from 'zhin.js/adapter';
import {
  databaseHostToken,
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type DatabaseHostModel,
  type JsonValue,
  type NormalizedPluginConsoleRpcMethod,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcDefinition,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
  type PluginConsoleRpcMethod,
  type PluginDatabaseHost,
} from 'zhin.js';
import { githubConsoleSpec } from './console-spec.js';
import { GithubEndpoint } from './endpoint.js';
import {
  GhClient,
  redactGithubSecrets,
  type GitHubInstallationRepoSummary,
  type GitHubInstallationSummary,
  type GitHubRateLimitSnapshot,
} from './gh-client.js';
import { GITHUB_OAUTH_USERS_TABLE } from './oauth-users.js';
import {
  normalizeAutoReplyRepos,
  normalizeWebhookPath,
  resolveGithubConfig,
} from './protocol.js';
import type { EventType } from './types.js';
import type { GithubWebhookEventRecord } from './webhook.js';
import {
  assertRepoFullName,
  scanManagedWorkspaces,
  type ManagedWorkspaceRepo,
} from './workspace-manager.js';

export type {
  EventType,
  GitHubInstallationRepoSummary,
  GitHubInstallationSummary,
  GitHubRateLimitSnapshot,
  ManagedWorkspaceRepo,
};

export type VerifyAppResult = Awaited<ReturnType<GhClient['verifyAppCredentials']>>;

const SUBSCRIPTIONS_TABLE = 'github_subscriptions';
const VALID_SUBSCRIPTION_EVENTS: readonly EventType[] = [
  'push',
  'issue',
  'star',
  'fork',
  'unstar',
  'pull_request',
];
const DEFAULT_SUBSCRIPTION_EVENTS: readonly EventType[] = [
  'push',
  'issue',
  'pull_request',
];
const VALID_EVENT_SET = new Set<string>(VALID_SUBSCRIPTION_EVENTS);

export interface GithubSubscriptionSummary {
  id: number;
  repo: string;
  events: EventType[];
  target_id: string;
  target_type: string;
  adapter: string;
  endpoint: string;
}

export interface GithubOAuthUserSummary {
  id: number;
  platform: string;
  platform_uid: string;
  github_login: string;
  created_at: number;
}

export interface GithubEndpointWorkbenchView {
  id: string;
  instanceId: string;
  desiredEnabled: boolean;
  started: boolean;
  open: boolean;
  stopped: boolean;
  startPhase: string | null;
  startAttempt: number;
  startFailure: {
    code: string;
    at: number;
    category?: string;
    message?: string;
  } | null;
  botUser: string | null;
  appId: string | null;
  appSlug: string | null;
  clientIdConfigured: boolean;
  host: string | null;
  webhookPath: string;
  webhookSecretConfigured: boolean;
  workspaceRoot: string;
  botLogin: string | null;
  autoReplyRepos: string[];
  lastSyncTime: number | null;
  lastSyncError: string | null;
  rateLimit: GitHubRateLimitSnapshot | null;
  installations: GitHubInstallationSummary[];
  webhook: {
    webhookPath: string;
    secretConfigured: boolean;
    routeRegistered: boolean;
    stats: {
      total: number;
      succeeded: number;
      failed: number;
      invalidSignature: number;
      lastEventAt: number | null;
    };
    recentEvents: GithubWebhookEventRecord[];
  };
  workspaces: ManagedWorkspaceRepo[];
}

export interface GithubWorkbenchResponse {
  defaults: {
    host: string | null;
    webhookPath: string;
    webhookSecretConfigured: boolean;
    botLogin: string | null;
    autoReplyRepos: string[];
    workspaceRoot: string;
  };
  endpoints: GithubEndpointWorkbenchView[];
  subscriptions: GithubSubscriptionSummary[];
  subscriptionsTotal: number;
  oauthUsers: GithubOAuthUserSummary[];
  oauthUsersTotal: number;
  workspaces: ManagedWorkspaceRepo[];
  rateLimit: GitHubRateLimitSnapshot | null;
  databaseReady: boolean;
  generatedAt: number;
}

function readString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function readGlobalDefaults(rawConfig: unknown): GithubWorkbenchResponse['defaults'] {
  const cfg = rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)
    ? (rawConfig as Record<string, unknown>)
    : {};
  const fallback = resolveGithubConfig({ id: 'default', app_id: '0', private_key: 'placeholder' });
  const host = readString(cfg.host) ?? null;
  const rawWebhookPath = readString(cfg.webhook_path);
  const webhookPath = rawWebhookPath ? normalizeWebhookPath(rawWebhookPath) : fallback.webhookPath;
  const webhookSecretConfigured = Boolean(readString(cfg.webhook_secret));
  const botLogin = readString(cfg.bot_login) ?? null;
  const autoReplyRepos = [...normalizeAutoReplyRepos(
    cfg.auto_reply_repos as readonly string[] | string | undefined,
  )];
  const workspaceRoot = readString(cfg.workspace_root) ?? fallback.workspaceRoot;
  return {
    host,
    webhookPath,
    webhookSecretConfigured,
    botLogin,
    autoReplyRepos,
    workspaceRoot,
  };
}

function resolveDatabase(resources: AdapterConsoleResources): PluginDatabaseHost | undefined {
  if (!resources || typeof resources.has !== 'function' || !resources.has(databaseHostToken)) {
    return undefined;
  }
  return resources.use(databaseHostToken);
}

async function selectAllRows(model: DatabaseHostModel): Promise<Array<Record<string, unknown>>> {
  const selection = model.select() as unknown as PromiseLike<Array<Record<string, unknown>>> & {
    where?: (query: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  };
  const rows = typeof selection?.then === 'function'
    ? await selection
    : typeof selection?.where === 'function'
      ? await selection.where({})
      : [];
  return Array.isArray(rows) ? rows : [];
}

function parseSubscriptionEventsField(raw: unknown): EventType[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = trimmed.split(',');
      }
    } else if (trimmed) {
      list = trimmed.split(',');
    }
  }
  const normalized: EventType[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const ev = item.trim();
    if (VALID_EVENT_SET.has(ev) && !seen.has(ev)) {
      seen.add(ev);
      normalized.push(ev as EventType);
    }
  }
  return normalized;
}

function normalizeSubscriptionEventsInput(raw: unknown): EventType[] {
  if (raw === undefined || raw === null) {
    return [...DEFAULT_SUBSCRIPTION_EVENTS];
  }
  let items: string[];
  if (Array.isArray(raw)) {
    items = raw.map((item) => String(item).trim()).filter(Boolean);
  } else if (typeof raw === 'string') {
    items = raw.split(',').map((item) => item.trim()).filter(Boolean);
  } else {
    throw new PluginConsoleRpcError(
      'invalid_input',
      `events 格式不正确，可选值：${VALID_SUBSCRIPTION_EVENTS.join(', ')}`,
    );
  }
  if (items.length === 0) {
    throw new PluginConsoleRpcError(
      'invalid_input',
      `请至少选择一个订阅事件（${VALID_SUBSCRIPTION_EVENTS.join(', ')}）`,
    );
  }
  const invalid = items.filter((item) => !VALID_EVENT_SET.has(item));
  if (invalid.length > 0) {
    throw new PluginConsoleRpcError(
      'invalid_input',
      `不支持的事件类型：${invalid.join(', ')}（可选：${VALID_SUBSCRIPTION_EVENTS.join(', ')}）`,
    );
  }
  return [...new Set(items)] as EventType[];
}

function mapSubscriptionRow(row: Record<string, unknown>): GithubSubscriptionSummary {
  return {
    id: Number(row.id) || 0,
    repo: String(row.repo ?? ''),
    events: parseSubscriptionEventsField(row.events),
    target_id: String(row.target_id ?? ''),
    target_type: String(row.target_type ?? 'group'),
    adapter: String(row.adapter ?? ''),
    endpoint: String(row.endpoint ?? ''),
  };
}

function mapOAuthUserRow(row: Record<string, unknown>): GithubOAuthUserSummary {
  // Never project access_token to Console RPC responses.
  return {
    id: Number(row.id) || 0,
    platform: String(row.platform ?? ''),
    platform_uid: String(row.platform_uid ?? ''),
    github_login: String(row.github_login ?? ''),
    created_at: Number(row.created_at) || 0,
  };
}

function safeOwnedAdapter(call: PluginConsoleRpcCall): AdapterInstance | undefined {
  if (!call.runtime) return undefined;
  try {
    return ownedConsoleAdapter(githubConsoleSpec, call);
  } catch {
    return undefined;
  }
}

function toMethodDef(method: NormalizedPluginConsoleRpcMethod): PluginConsoleRpcMethod {
  return {
    ...(method.page !== undefined ? { page: method.page } : {}),
    ...(method.requiredPermissions.length > 0 ? { requiredPermissions: method.requiredPermissions } : {}),
    ...(method.requiredRoles.length > 0 ? { requiredRoles: method.requiredRoles } : {}),
    ...(method.anyOfPermissions.length > 0 ? { anyOfPermissions: method.anyOfPermissions } : {}),
    handler: method.handler,
  };
}

function requireDatabaseModel(resources: AdapterConsoleResources, table: string): DatabaseHostModel {
  const db = resolveDatabase(resources);
  if (!db?.started) {
    throw new PluginConsoleRpcError('unavailable', '数据库尚未就绪，请先确认 database 插件已启动');
  }
  const model = db.models.get(table);
  if (!model) {
    throw new PluginConsoleRpcError('unavailable', `数据表 ${table} 尚未注册`);
  }
  return model;
}

function normalizeStartFailure(
  failure: EndpointChildView['startFailure'],
): GithubEndpointWorkbenchView['startFailure'] {
  if (!failure) return null;
  return {
    code: failure.code,
    at: failure.at,
    ...(failure.category ? { category: failure.category } : {}),
    ...(failure.message ? { message: redactGithubSecrets(failure.message, []) } : {}),
  };
}

function mergeWorkspaceRoots(
  endpoints: readonly GithubEndpointWorkbenchView[],
  defaultRoot: string,
): ManagedWorkspaceRepo[] {
  const seenRoots = new Set<string>();
  const merged = new Map<string, ManagedWorkspaceRepo>();
  for (const ep of endpoints) {
    if (ep.workspaceRoot) seenRoots.add(ep.workspaceRoot);
    for (const ws of ep.workspaces) {
      merged.set(ws.path, ws);
    }
  }
  if (defaultRoot && !seenRoots.has(defaultRoot)) {
    for (const ws of scanManagedWorkspaces(defaultRoot, 50)) {
      merged.set(ws.path, ws);
    }
  }
  return [...merged.values()]
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 50);
}

export function createGithubConsoleRpc(
  resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...githubConsoleSpec,
    getConfig,
  });
  const page = 'index';
  const readPermissions = githubConsoleSpec.readPermission ? [githubConsoleSpec.readPermission] : undefined;
  const writePermissions = githubConsoleSpec.writePermission ? [githubConsoleSpec.writePermission] : undefined;

  const baseStatus = baseRpc.methods.get('status');
  const baseDrift = baseRpc.methods.get('endpoint-drift');
  if (!baseStatus || !baseDrift) {
    throw new Error('createAdapterConsoleRpc did not provide status/endpoint-drift');
  }

  const baseActions: Record<string, PluginConsoleRpcMethod> = {};
  for (const [name, method] of baseRpc.methods.entries()) {
    if (!method.readOnly) {
      baseActions[name] = toMethodDef(method);
    }
  }

  const queries: PluginConsoleRpcDefinition['queries'] = {
    'endpoint-drift': toMethodDef(baseDrift),
    workbench: {
      page,
      ...(readPermissions ? { requiredPermissions: readPermissions } : {}),
      handler: async (_input, call): Promise<PluginConsoleRpcJson> => {
        const defaults = readGlobalDefaults(getConfig());
        const adapter = safeOwnedAdapter(call);
        const runtimeEntries = (adapter?.runtimeEntries() ?? []) as readonly EndpointChildView<GithubEndpoint>[];
        const configViews = new Map<string, Readonly<Record<string, string>>>();
        if (adapter) {
          for (const view of adapter.configurationView(githubConsoleSpec.fields) ?? []) {
            configViews.set(view.id, view.values);
          }
        }

        const endpoints: GithubEndpointWorkbenchView[] = runtimeEntries.map((entry) => {
          const id = entry.desired.endpointId;
          const live = entry.endpoint instanceof GhClient ? entry.endpoint : undefined;
          const cfgValues = configViews.get(id);
          const host = live ? (live.config.host ?? null) : (readString(cfgValues?.host) ?? defaults.host);
          const webhookPath = live
            ? live.config.webhookPath
            : normalizeWebhookPath(readString(cfgValues?.webhook_path) ?? defaults.webhookPath);
          const webhookSecretConfigured = live
            ? Boolean(live.config.webhookSecret)
            : Boolean(readString(cfgValues?.webhook_secret));
          const workspaceRoot = live
            ? live.config.workspaceRoot
            : (readString(cfgValues?.workspace_root) ?? defaults.workspaceRoot);
          const botLogin = live
            ? (live.config.botLogin ?? null)
            : (readString(cfgValues?.bot_login) ?? defaults.botLogin);
          const autoReplyRepos = live
            ? [...live.config.autoReplyRepos]
            : [...(cfgValues?.auto_reply_repos !== undefined
              ? normalizeAutoReplyRepos(cfgValues.auto_reply_repos)
              : defaults.autoReplyRepos)];
          const workspaces = live
            ? live.workspaceManager.listWorkspaces(50)
            : scanManagedWorkspaces(workspaceRoot, 50);

          return {
            id,
            instanceId: entry.desired.instanceId,
            desiredEnabled: entry.desired.desiredEnabled,
            started: entry.started,
            open: entry.open,
            stopped: entry.stopped,
            startPhase: entry.startPhase ?? null,
            startAttempt: entry.startAttempt,
            startFailure: normalizeStartFailure(entry.startFailure),
            botUser: live ? (live.authenticatedUser ?? live.getBotLogin() ?? null) : null,
            appId: live ? String(live.config.appId) : null,
            appSlug: live?.appSlug ?? null,
            clientIdConfigured: Boolean(live?.clientId),
            host,
            webhookPath,
            webhookSecretConfigured,
            workspaceRoot,
            botLogin,
            autoReplyRepos,
            lastSyncTime: live && live.lastSyncTime > 0 ? live.lastSyncTime : null,
            lastSyncError: live?.lastSyncError ?? null,
            rateLimit: live?.rateLimit ?? null,
            installations: live ? live.getInstallationsSummary() : [],
            webhook: live
              ? live.getWebhookDiagnostics()
              : {
                  webhookPath,
                  secretConfigured: webhookSecretConfigured,
                  routeRegistered: false,
                  stats: {
                    total: 0,
                    succeeded: 0,
                    failed: 0,
                    invalidSignature: 0,
                    lastEventAt: null,
                  },
                  recentEvents: [],
                },
            workspaces,
          };
        });

        const db = resolveDatabase(resources);
        const databaseReady = Boolean(db?.started);
        let subscriptions: GithubSubscriptionSummary[] = [];
        let oauthUsers: GithubOAuthUserSummary[] = [];

        if (databaseReady && db) {
          const subModel = db.models.get(SUBSCRIPTIONS_TABLE);
          if (subModel) {
            const rows = await selectAllRows(subModel);
            subscriptions = rows
              .map(mapSubscriptionRow)
              .sort((a, b) => b.id - a.id);
          }
          const oauthModel = db.models.get(GITHUB_OAUTH_USERS_TABLE);
          if (oauthModel) {
            const rows = await selectAllRows(oauthModel);
            oauthUsers = rows
              .map(mapOAuthUserRow)
              .sort((a, b) => b.created_at - a.created_at || b.id - a.id);
          }
        }

        const rateLimit = endpoints.find((ep) => ep.rateLimit !== null)?.rateLimit ?? null;
        const workspaces = mergeWorkspaceRoots(endpoints, defaults.workspaceRoot);

        const payload: GithubWorkbenchResponse = {
          defaults,
          endpoints,
          subscriptions,
          subscriptionsTotal: subscriptions.length,
          oauthUsers,
          oauthUsersTotal: oauthUsers.length,
          workspaces,
          rateLimit,
          databaseReady,
          generatedAt: Date.now(),
        };
        return payload as unknown as PluginConsoleRpcJson;
      },
    },
  };

  const actions: PluginConsoleRpcDefinition['actions'] = {
    ...baseActions,
    'verify-app': {
      page,
      ...(writePermissions ? { requiredPermissions: writePermissions } : {}),
      handler: async (input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> => {
        const endpointId = readString(input.endpointId) ?? readString(input.id);
        const adapter = safeOwnedAdapter(call);
        const entries = (adapter?.runtimeEntries() ?? []) as readonly EndpointChildView<GithubEndpoint>[];
        const targetEntry = endpointId
          ? entries.find((entry) => entry.desired.endpointId === endpointId || entry.desired.instanceId === endpointId)
          : undefined;
        const liveEndpoint = targetEntry?.endpoint instanceof GithubEndpoint ? targetEntry.endpoint : undefined;

        const rawAppId = readString(input.app_id) ?? (typeof input.app_id === 'number' ? String(input.app_id) : undefined);
        const inputAppId = rawAppId && rawAppId !== '••••••' ? rawAppId : undefined;
        const rawKey = typeof input.private_key === 'string' ? input.private_key.trim() : '';
        const hasExplicitKey = Boolean(rawKey) && rawKey !== '••••••';
        const hasHostInput = Object.prototype.hasOwnProperty.call(input, 'host');
        const inputHost = hasHostInput ? readString(input.host) : liveEndpoint?.config.host;

        // 当针对运行中的既有账号验证且用户未改私钥/App ID/Host 时，直接触发实时实例验证并刷新安装缓存
        if (
          liveEndpoint &&
          !hasExplicitKey &&
          (!inputAppId || inputAppId === String(liveEndpoint.config.appId)) &&
          (!hasHostInput || inputHost === liveEndpoint.config.host)
        ) {
          const result = await liveEndpoint.verifyAppCredentials();
          return result as unknown as PluginConsoleRpcJson;
        }

        const appId = inputAppId ?? liveEndpoint?.config.appId;
        const privateKey = hasExplicitKey ? rawKey : liveEndpoint?.config.privateKey;
        if (!appId || !privateKey) {
          throw new PluginConsoleRpcError(
            'invalid_input',
            '请填写 App ID 与 Private Key（未运行账号需要重新提供私钥才能验证）',
          );
        }

        const probe = new GhClient({
          ...(inputHost ? { host: inputHost } : {}),
          appAuth: { appId, privateKey },
        });
        const result = await probe.verifyAppCredentials();
        return result as unknown as PluginConsoleRpcJson;
      },
    },
    'sync-installations': {
      page,
      ...(writePermissions ? { requiredPermissions: writePermissions } : {}),
      handler: async (input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> => {
        const adapter = ownedConsoleAdapter(githubConsoleSpec, call);
        const entries = adapter.runtimeEntries() as readonly EndpointChildView<GithubEndpoint>[];
        const requestedId = readString(input.endpointId) ?? readString(input.id);

        let targets: EndpointChildView<GithubEndpoint>[];
        if (requestedId) {
          const found = entries.find(
            (entry) => entry.desired.endpointId === requestedId || entry.desired.instanceId === requestedId,
          );
          if (!found) {
            throw new PluginConsoleRpcError('not_found', `未找到 GitHub 账号 ${requestedId}`);
          }
          if (!(found.endpoint instanceof GhClient) || !found.started) {
            throw new PluginConsoleRpcError('unavailable', `账号 ${found.desired.endpointId} 尚未启动，请先启动后再同步 Installations`);
          }
          targets = [found];
        } else {
          targets = entries.filter(
            (entry) => entry.started && entry.endpoint instanceof GhClient,
          );
          if (targets.length === 0) {
            throw new PluginConsoleRpcError('unavailable', '当前没有运行中的 GitHub App 账号可同步');
          }
        }

        const syncedEndpoints: Array<Record<string, JsonValue>> = [];
        for (const entry of targets) {
          const endpoint = entry.endpoint!;
          try {
            await endpoint.syncInstallations();
          } catch (error) {
            throw new PluginConsoleRpcError(
              'unavailable',
              endpoint.safeReason(error instanceof Error ? error.message : String(error)) || '同步 Installations 失败',
            );
          }
          await endpoint.refreshRateLimit().catch(() => null);
          syncedEndpoints.push({
            id: entry.desired.endpointId,
            lastSyncTime: endpoint.lastSyncTime || Date.now(),
            lastSyncError: endpoint.lastSyncError,
            rateLimit: endpoint.rateLimit as unknown as JsonValue,
            installations: endpoint.getInstallationsSummary() as unknown as JsonValue,
          });
        }

        return {
          ok: true,
          syncedCount: syncedEndpoints.length,
          endpoints: syncedEndpoints,
        };
      },
    },
    'subscription-add': {
      page,
      ...(writePermissions ? { requiredPermissions: writePermissions } : {}),
      handler: async (input: PluginConsoleRpcInput): Promise<PluginConsoleRpcJson> => {
        const model = requireDatabaseModel(resources, SUBSCRIPTIONS_TABLE);
        const repoRaw = readString(input.repo);
        if (!repoRaw) {
          throw new PluginConsoleRpcError('invalid_input', '请填写仓库全名（如 owner/repo）');
        }
        let repo: string;
        try {
          repo = assertRepoFullName(repoRaw);
        } catch (error) {
          throw new PluginConsoleRpcError(
            'invalid_input',
            error instanceof Error ? error.message : '仓库格式不正确，应为 owner/repo',
          );
        }

        const targetId = readString(input.target_id);
        const adapterName = readString(input.adapter);
        const endpointName = readString(input.endpoint);
        const targetType = readString(input.target_type) ?? 'group';
        if (!adapterName || !endpointName || !targetId) {
          throw new PluginConsoleRpcError(
            'invalid_input',
            '请完整填写投递目标（adapter、endpoint 与 target_id）',
          );
        }
        const events = normalizeSubscriptionEventsInput(input.events);

        const rows = await selectAllRows(model);
        const existing = rows.find(
          (row) =>
            String(row.repo ?? '') === repo &&
            String(row.target_id ?? '') === targetId &&
            String(row.adapter ?? '') === adapterName &&
            String(row.endpoint ?? '') === endpointName,
        );

        if (existing && existing.id !== undefined) {
          await model.update({ events, target_type: targetType }).where({ id: existing.id });
          return {
            ok: true,
            updated: true,
            subscription: {
              id: Number(existing.id),
              repo,
              events,
              target_id: targetId,
              target_type: targetType,
              adapter: adapterName,
              endpoint: endpointName,
            } as unknown as JsonValue,
          };
        }

        const nextId = Math.max(Date.now(), ...rows.map((row) => (Number(row.id) || 0) + 1));
        const inserted: GithubSubscriptionSummary = {
          id: nextId,
          repo,
          events,
          target_id: targetId,
          target_type: targetType,
          adapter: adapterName,
          endpoint: endpointName,
        };
        await model.insert(inserted as unknown as Record<string, unknown>);
        return {
          ok: true,
          updated: false,
          subscription: inserted as unknown as JsonValue,
        };
      },
    },
    'subscription-remove': {
      page,
      ...(writePermissions ? { requiredPermissions: writePermissions } : {}),
      handler: async (input: PluginConsoleRpcInput): Promise<PluginConsoleRpcJson> => {
        const model = requireDatabaseModel(resources, SUBSCRIPTIONS_TABLE);
        const idNum = Number(input.id);
        if (!Number.isSafeInteger(idNum) || idNum <= 0) {
          throw new PluginConsoleRpcError('invalid_input', '需要有效的订阅 ID');
        }
        const rows = await selectAllRows(model);
        const matched = rows.find((row) => Number(row.id) === idNum);
        if (!matched) {
          throw new PluginConsoleRpcError('not_found', `未找到订阅记录 #${idNum}`);
        }
        await model.delete().where({ id: matched.id });
        return { ok: true, id: idNum };
      },
    },
    'oauth-unbind': {
      page,
      ...(writePermissions ? { requiredPermissions: writePermissions } : {}),
      handler: async (input: PluginConsoleRpcInput): Promise<PluginConsoleRpcJson> => {
        const model = requireDatabaseModel(resources, GITHUB_OAUTH_USERS_TABLE);
        const rows = await selectAllRows(model);
        const idNum = input.id !== undefined ? Number(input.id) : NaN;
        const platform = readString(input.platform);
        const platformUid = readString(input.platform_uid);

        let matched: Record<string, unknown> | undefined;
        if (Number.isSafeInteger(idNum) && idNum > 0) {
          matched = rows.find((row) => Number(row.id) === idNum);
        } else if (platform && platformUid) {
          matched = rows.find(
            (row) => String(row.platform ?? '') === platform && String(row.platform_uid ?? '') === platformUid,
          );
        } else {
          throw new PluginConsoleRpcError('invalid_input', '请提供绑定记录 id，或同时提供 platform 与 platform_uid');
        }

        if (!matched) {
          throw new PluginConsoleRpcError('not_found', '未找到匹配的 OAuth 绑定记录');
        }
        if (matched.id !== undefined) {
          await model.delete().where({ id: matched.id });
        } else {
          await model.delete().where({
            platform: String(matched.platform ?? ''),
            platform_uid: String(matched.platform_uid ?? ''),
          });
        }
        return {
          ok: true,
          id: Number(matched.id ?? 0),
          platform: String(matched.platform ?? ''),
          platform_uid: String(matched.platform_uid ?? ''),
          github_login: String(matched.github_login ?? ''),
        };
      },
    },
  };

  return definePluginConsoleRpc({
    ...(baseRpc.permissions && baseRpc.permissions.length > 0 ? { permissions: baseRpc.permissions } : {}),
    status: toMethodDef(baseStatus),
    queries,
    actions,
  });
}

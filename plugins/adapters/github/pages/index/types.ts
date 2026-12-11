export type WorkbenchLocale = 'zh-CN' | 'en';

export type GithubEventType = 'push' | 'issue' | 'star' | 'fork' | 'unstar' | 'pull_request';

export interface AdapterConsoleFieldView {
  key: string;
  type?: 'string' | 'number' | 'boolean';
  required: boolean;
  env: boolean;
  secret: boolean;
  label?: string;
  labelI18n?: Record<string, string>;
  group?: string;
  groupI18n?: Record<string, string>;
  description?: string;
  descriptionI18n?: Record<string, string>;
  placeholder?: string;
  placeholderI18n?: Record<string, string>;
  options?: Array<{
    value: string;
    label: string;
    labelI18n?: Record<string, string>;
  }>;
}

export interface AdapterRuntimeEndpointView {
  instanceId: string;
  canonicalId: string;
  endpointId: string;
  revision: number;
  desiredEnabled: boolean;
  epoch: number;
  incarnationId?: string;
  started: boolean;
  admitted: boolean;
  retiring?: boolean;
  removed?: boolean;
  startAttempt: number;
  startPhase?: 'failed' | 'retrying';
  nextRetryAt?: number;
  startFailure?: {
    code: string;
    at: number;
    category?: string;
    message?: string;
  };
  execution?: {
    instanceId: string;
    action: 'add' | 'update' | 'start' | 'stop' | 'remove' | 'replace';
    revision: number | null;
    status: 'pending' | 'applied' | 'failed';
    code?: string;
  };
}

export interface AdapterConsoleRuntimeView {
  adapterId: string;
  generation: number;
  revision: number | null;
  needsMigration: boolean;
  canManage: boolean;
  canMigrate: boolean;
  canUpdate: boolean;
  canReplace: boolean;
  mutableFields: string[];
  identityFields: string[];
  endpoints: AdapterRuntimeEndpointView[];
  lastMutation?: AdapterRuntimeEndpointView['execution'];
}

export interface AdapterConsoleConfiguredEntry {
  id: string;
  instanceId: string;
  values: Record<string, string>;
}

export interface AdapterConsoleStatusResponse {
  adapterKey: string;
  displayName: string;
  page: string;
  docsUrl?: string;
  idPattern?: string;
  idHint?: string;
  idHintI18n?: Record<string, string>;
  fields: AdapterConsoleFieldView[];
  canAdd: boolean;
  canRemove: boolean;
  configStore: boolean;
  running: Array<{ id: string; mode?: string }>;
  configured: Array<{ id: string; instanceId?: string } & Record<string, unknown>>;
  runtime?: AdapterConsoleRuntimeView;
  extra?: Record<string, string | number | boolean>;
}

export interface AdapterEndpointDriftEntry {
  id: string;
  kind: 'in_sync' | 'config_only' | 'snapshot_only' | 'changed' | 'unmanaged';
  fields?: Array<{ path: string; kind: string }>;
}

export interface AdapterDriftReport {
  authority: 'snapshot' | 'config';
  generation?: number | null;
  canImport?: boolean;
  canWriteback?: boolean;
  entries: AdapterEndpointDriftEntry[];
}

export interface AdapterMutationResult {
  saved: boolean;
  restartRequired: boolean;
  message?: string;
  execution: {
    status: 'pending' | 'applied' | 'failed';
    action: string;
    code?: string;
  };
  runtime: AdapterConsoleRuntimeView;
}

export interface GitHubInstallationRepoSummary {
  fullName: string;
  private: boolean;
  defaultBranch?: string;
}

export interface GitHubInstallationSummary {
  id: number;
  accountLogin: string;
  accountType: string;
  targetType: string;
  tokenStatus: 'valid' | 'expiring' | 'expired' | 'none';
  tokenExpiresAt?: number;
  repos: GitHubInstallationRepoSummary[];
  repoCount: number;
}

export interface GitHubRateLimitSnapshot {
  limit: number;
  remaining: number;
  resetAt: number;
  resource?: string;
  updatedAt: number;
}

export interface GithubWebhookEventRecord {
  id: string;
  timestamp: number;
  event: string;
  action?: string;
  repo?: string;
  sender?: string;
  deliveryId?: string;
  statusCode: number;
  outcome:
    | 'admitted_inbound'
    | 'platform_event'
    | 'invalid_signature'
    | 'bad_request'
    | 'unconfigured'
    | 'dispatch_failed';
  detail?: string;
}

export interface ManagedWorkspaceRepo {
  repo: string;
  path: string;
  branch?: string;
  updatedAt?: number;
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

export interface GithubSubscriptionSummary {
  id: number;
  repo: string;
  events: GithubEventType[];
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

export interface VerifyAppResult {
  ok: boolean;
  appName?: string;
  appSlug?: string;
  botLogin?: string;
  message: string;
  installations: GitHubInstallationSummary[];
  rateLimit: GitHubRateLimitSnapshot | null;
}

export interface RemoteEndpointListItem {
  adapter: string;
  name?: string;
  connected?: boolean;
  status?: string;
  endpoint?: {
    id?: string;
    adapter?: string;
  };
}

export interface RemoteInboxConversationItem {
  adapter?: string;
  endpointId?: string;
  conversation?: {
    id?: string;
    kind?: string;
    name?: string;
  };
  sender?: {
    id?: string;
    name?: string;
  };
  lastMessageAt?: number;
}

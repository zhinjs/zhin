import type { ConsoleLocale } from '@zhin.js/client';

export type WorkbenchLocale = ConsoleLocale;

export type {
  EventType as GithubEventType,
  GithubEndpointWorkbenchView,
  GithubOAuthUserSummary,
  GithubSubscriptionSummary,
  GithubWorkbenchResponse,
  GitHubInstallationRepoSummary,
  GitHubInstallationSummary,
  GitHubRateLimitSnapshot,
  ManagedWorkspaceRepo,
  VerifyAppResult,
} from '../../src/console.js';
export type { GithubWebhookEventRecord } from '../../src/webhook.js';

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
  configured: Array<{ id: string; instanceId?: string; values?: Record<string, string> } & Record<string, unknown>>;
  runtime?: AdapterConsoleRuntimeView;
  extra?: Record<string, string | number | boolean>;
}

export interface AdapterEndpointDriftEntry {
  id: string;
  kind: 'in_sync' | 'config_only' | 'snapshot_only' | 'changed' | 'unmanaged';
  /** `console`: added in the Console, or imported and cleared from the file; not drift. */
  origin?: string;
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

export interface AdapterConsoleConnectionTest {
  reachable?: boolean;
  connected: boolean;
  status?: string;
  transportState?: string;
  phase?: string;
  pendingLogin?: boolean;
  latencyMs?: number;
  message?: string;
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
  endpointKey?: string;
  channel?: {
    id?: string;
    type?: string;
    name?: string;
  };
  conversation?: {
    id?: string;
    kind?: string;
    name?: string;
    endpoint?: {
      id?: string;
      adapter?: string;
    };
  };
  sender?: {
    id?: string;
    name?: string;
  };
  timestamp?: number;
  lastMessageAt?: number;
}

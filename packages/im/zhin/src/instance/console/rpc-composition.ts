import type { ImRuntime } from '@zhin.js/core/runtime';
import type {
  AuthenticatedTokenPrincipal,
  AuthScope,
  ConsoleAccess,
  ConsoleEventHub,
  PluginManagementPort,
} from '@zhin.js/http';
import type { ConsoleRuntime } from '@zhin.js/pagemanager/plugin-runtime';
import type { DatabaseHost, SnapshotReader } from '@zhin.js/kernel';
import type { PluginLifecycleStore } from '@zhin.js/runtime';

export interface ConsoleRpcComposition {
  readonly consoleRuntime: ConsoleRuntime;
  readonly projectRoot: string;
  readonly hub: ConsoleEventHub;
  readonly pluginLifecycleFile: string;
  readonly pluginLifecycleStore: PluginLifecycleStore;
  readonly configuration: ConsoleRpcConfigurationPort;
  readonly pluginManagement?: PluginManagementPort;
  readonly im?: ImRuntime;
  readonly onRestart?: () => void;
  /** Says what a `files:save` did to the running instance; without it the reply only confirms the write. */
  readonly observeFileSave?: import('./file-save-effect.js').ProjectFileSaveObserver;
  readonly databaseHost?: DatabaseHost;
  readonly scheduleHost?: unknown;
  readonly snapshots?: SnapshotReader;
  /** Host-owned Console methods resolved from each request's captured Root lease. */
  readonly hostConsoleRpc?: import('./plugin-console-rpc.js').HostConsoleRpcFactory;
  /** Conversation-level feature overrides and in-chat feature admins (ADR 0055). */
  readonly featureStores?: import('./console-feature-rpc.js').FeatureStores;
  /** Agent Host facts for attention (#1270): model accounts needing an operator, ineffective purposes. */
  readonly agentInsights?: import('./agent-insights.js').AgentInsightsSource;
  /** Instance runtime failure journal (#1270): reasons kept across restarts. */
  readonly runtimeFailures?: import('./runtime-failures.js').RuntimeFailureJournal;
  /** Speech features whose external command cannot run (#1250 第 29 批), for the attention inbox. */
  readonly speechIssues?: () => readonly import('./attention.js').AttentionSpeechIssue[];
}

/**
 * `environmentWrite`: the caller holds `ops.env.write`, so secret literals of a config write may be
 * moved into `.env` (#1250). Omitted / false: such a write is refused (`env-write-required`).
 */
export interface ConfigWriteAuthority {
  readonly environmentWrite?: boolean;
}

export interface ConsoleRpcConfigurationPort {
  readSource(): Promise<import('@zhin.js/console').ConsoleConfigSource>;
  readDocument(): Promise<Record<string, unknown>>;
  /** Literal secret paths of the stored configuration (ADR 0057); never values. */
  readLiteralSecrets?(): Promise<readonly { readonly path: readonly string[] }[]>;
  apply?(expectedRevision: string): Promise<import('@zhin.js/console').ConsoleConfigApplyResult>;
  replaceSource(
    source: string,
    expectedRevision: string,
  ): Promise<{ readonly revision: string; readonly restartRequired: boolean } & import('@zhin.js/console').ConsoleConfigApplicationStatus>;
  setKey(pluginName: string, data: unknown, options?: ConfigWriteAuthority): Promise<{ restartRequired: boolean } & import('@zhin.js/console').ConsoleConfigApplicationStatus>;
  patch(request: import('@zhin.js/console').ConsoleConfigPatchRequest, options?: ConfigWriteAuthority): Promise<import('@zhin.js/console').ConsoleConfigPatchResult>;
  readProject?(request: import('@zhin.js/console').ConsoleConfigProjectReadRequest): Promise<import('@zhin.js/console').ConsoleConfigProjectRead>;
  patchProject?(request: Omit<import('@zhin.js/console').ConsoleConfigPatchRequest, 'instanceKey'>, options?: ConfigWriteAuthority): Promise<import('@zhin.js/console').ConsoleConfigProjectPatchResult>;
  removeKey(pluginName: string): Promise<{ restartRequired: boolean } & import('@zhin.js/console').ConsoleConfigApplicationStatus>;
  readEnvironmentFile(filename: string): Promise<string>;
  writeEnvironmentFile(filename: string, content: string): Promise<void>;
  /** Masked `env:get` view (issue #1250); without it `env:get` answers "not configured". */
  readEnvironmentView?(filename: string): Promise<import('@zhin.js/console').ConsoleEnvFileView>;
  revealEnvironmentVariable?(filename: string, key: string): Promise<import('@zhin.js/console').ConsoleEnvRevealResult>;
  updateEnvironmentVariables?(filename: string, changes: unknown): Promise<{ readonly changed: readonly string[] }>;
  replaceEnvironmentFile?(filename: string, content: string): Promise<void>;
  readSchema(pluginName?: string): Promise<unknown>;
  readAllSchemas(): Promise<Record<string, unknown>>;
  validatePluginConfig(pluginName: string, data: unknown): Promise<import('@zhin.js/http').PluginConfigValidation>;
  listKeys(): Promise<string[]>;
}

export interface ConsoleRpcRequestIdentity {
  readonly authScope: AuthScope;
  /** Page/RPC access of the bearer token; omitted means public access. */
  readonly access?: ConsoleAccess;
  readonly authenticatedPrincipal?: AuthenticatedTokenPrincipal;
}

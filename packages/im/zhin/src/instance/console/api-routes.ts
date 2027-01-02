import { registerConsoleRestPages, type ConsoleEventHub, type HttpHost } from '@zhin.js/http';
import type { ImRuntime } from '@zhin.js/core/runtime';
import type { ConsoleRuntime } from '@zhin.js/pagemanager/plugin-runtime';
import type {
  DatabaseHost,
  RuntimeSnapshot,
  SnapshotReader,
} from '@zhin.js/kernel';
import {
  createPluginLifecycleStore,
  resolvePluginLifecycleFile,
  type PluginLifecycleStore,
} from '@zhin.js/runtime';
import { registerAgentConsoleRoutes } from './agent-routes.js';
import { createAgentRuntimeLeaseResolver } from './agent-runtime-resolver.js';
import { ConsoleConfigurationStore } from '@zhin.js/gateway/config';
import { isKnownConversationSession } from './conversation-session.js';
import { registerConversationHistoryRoutes } from './conversation-history-routes.js';
import { registerConversationResultRoutes } from './conversation-result-routes.js';
import { registerConversationOutcomeRoutes } from './conversation-outcome-routes.js';
import { registerDataMigrationRoutes } from './data-migration-routes.js';
import { registerInteractionRoutes } from './interaction-routes.js';
import { registerWorkspaceConversationRoutes } from './workspace-conversation-routes.js';
import { registerConsoleEntryRoutes } from './entry-routes.js';
import { registerConsoleEventRoutes } from './events.js';
import { normalizeBase } from '@zhin.js/gateway/http';
import { registerConsolePluginRoutes } from './plugin-routes.js';
import type { PluginManagementOptions, PluginManagementWorkflow } from '@zhin.js/gateway/plugin-management';
import { registerConsoleRpcRoute } from './rpc-route.js';
import { registerConsoleSystemRoutes } from './system-routes.js';
import { registerMessageDiagnosticRoutes } from './message-diagnostic-routes.js';
import { registerMessageSendRoutes } from './message-send-routes.js';
import { registerPluginTaskRoutes } from './plugin-task-routes.js';
import { registerPermissionExplanationRoutes } from './permission-explanation-routes.js';
import { hideErrorPaths, hideManagementPaths } from './server-paths.js';

/**
 * Console uses the same installation authority as CLI; lazy-loads the workflow on first call.
 * Answers and errors reach anyone with `feature.view`, so absolute server paths are removed here,
 * for every Console surface at once (plugin pages, RPC, attention).
 */
export function createPluginManagementPort(projectRoot: string, options: PluginManagementOptions = {}): PluginManagementWorkflow {
  let workflowPromise: Promise<PluginManagementWorkflow> | undefined;
  const load = (): Promise<PluginManagementWorkflow> => {
    workflowPromise ??= import('@zhin.js/gateway/plugin-management')
      .then(({ PluginManagementWorkflow: Workflow }) => new Workflow(projectRoot, options))
      .catch((error) => {
        workflowPromise = undefined;
        throw error;
      });
    return workflowPromise;
  };
  return new Proxy({} as PluginManagementWorkflow, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      return async (...args: unknown[]) => {
        try {
          const workflow = await load();
          const member = (workflow as unknown as Record<PropertyKey, unknown>)[prop];
          if (typeof member !== 'function') return member;
          return hideManagementPaths(await (member as (...a: unknown[]) => unknown).apply(workflow, args), projectRoot);
        } catch (error) {
          throw hideErrorPaths(error, projectRoot);
        }
      };
    },
  });
}

export interface RegisterConsoleRoutesOptions {
  readonly pluginManagementActivity?: import('@zhin.js/gateway/plugin-management').PluginManagementActivity;
  readonly http: HttpHost;
  readonly consoleRuntime: ConsoleRuntime;
  readonly projectRoot: string;
  readonly apiBase?: string;
  readonly im?: ImRuntime;
  readonly onRestart?: () => void;
  /** Says what a `files:save` did to the running instance; without it the reply only confirms the write. */
  readonly observeFileSave?: import('./file-save-effect.js').ProjectFileSaveObserver;
  readonly databaseHost?: DatabaseHost;
  readonly snapshot?: () => RuntimeSnapshot | undefined;
  readonly scheduleHost?: unknown;
  readonly eventHub: ConsoleEventHub;
  readonly snapshots?: SnapshotReader;
  readonly pluginLifecycleFile?: string;
  readonly pluginLifecycleStore?: PluginLifecycleStore;
  readonly configuration: ConsoleConfigurationStore;
  readonly hostConsoleRpc?: import('./plugin-console-rpc.js').HostConsoleRpcFactory;
  /** Console access control (ADR 0049), installed by `installConsoleIam`. */
  readonly consoleIam?: () => import('@zhin.js/gateway/iam').ConsoleIamService | undefined;
  /** Conversation-level feature overrides and in-chat feature admins (ADR 0055). */
  readonly featureStores?: import('./console-feature-rpc.js').FeatureStores;
  /** Effective provider bindings and recent turns for the Agent workbench (#1250). */
  readonly agentInsights?: import('./agent-insights.js').AgentInsightsSource;
  /** Instance runtime failure journal (#1270). */
  readonly runtimeFailures?: import('./runtime-failures.js').RuntimeFailureJournal;
  /** Plugins the running generation left out because they failed (ADR 0072). */
  readonly quarantinedPlugins?: () => readonly import('@zhin.js/runtime').QuarantinedPlugin[];
  /** Speech features whose external command cannot run (#1250 第 29 批), for the attention inbox. */
  readonly speechIssues?: () => readonly import('./attention.js').AttentionSpeechIssue[];
}

/** Registers the Console HTTP surface without installing process-level subscriptions. */
export function registerConsoleRoutes(options: RegisterConsoleRoutesOptions): void {
  const {
    http,
    consoleRuntime,
    projectRoot,
    apiBase = '/api',
    im,
    onRestart,
    databaseHost,
    snapshot,
    scheduleHost,
    eventHub,
    snapshots,
    pluginLifecycleFile = resolvePluginLifecycleFile(projectRoot),
    pluginLifecycleStore = createPluginLifecycleStore(projectRoot),
    configuration,
  } = options;
  const base = normalizeBase(apiBase);

  registerConsoleRestPages(http, {
    fullScope: true,
    projectRoot,
    getEndpoints: im
      ? () => {
          im.endpoints.warmProfiles?.();
          return im.endpoints.list();
        }
      : undefined,
    acquireAgentRuntime: createAgentRuntimeLeaseResolver(projectRoot, snapshots, options.agentInsights),
    isKnownConversationSession: databaseHost
      ? (sessionKey) => isKnownConversationSession(databaseHost, sessionKey)
      : undefined,
    databaseHost: databaseHost
      ? {
        dialect: databaseHost.dialect,
        get started() { return databaseHost.started; },
        models: databaseHost.models,
      }
      : undefined,
  }, { apiBase: base });

  registerConsoleEntryRoutes({ http, consoleRuntime });
  registerConsoleSystemRoutes({ http, base, im, snapshot });
  registerMessageDiagnosticRoutes({ http, base, diagnostics: im?.messageDiagnostics });
  registerMessageSendRoutes({ http, base, im });
  registerConversationHistoryRoutes({ http, base, im, databaseHost, snapshots });
  registerConversationResultRoutes({ http, base, projectRoot, snapshots });
  registerConversationOutcomeRoutes({ http, base, outcomes: im?.messageOutcomes, snapshots });
  registerInteractionRoutes({ http, base, im, snapshots });
  registerDataMigrationRoutes({ http, base, projectRoot, snapshots });
  registerWorkspaceConversationRoutes({ http, base, snapshots, databaseHost });
  registerPluginTaskRoutes({ http, base, snapshots });
  registerPermissionExplanationRoutes({ http, base, snapshots });
  const pluginManagement = createPluginManagementPort(projectRoot, {
    activity: options.pluginManagementActivity,
    snapshots,
    ...(options.quarantinedPlugins ? { quarantined: options.quarantinedPlugins } : {}),
    lifecycleFile: pluginLifecycleFile,
    requestRestart: onRestart ? () => { setTimeout(onRestart, 500); } : undefined,
  });
  registerConsolePluginRoutes({
    http,
    base,
    projectRoot,
    pluginLifecycleFile,
    im,
    snapshot,
    pluginManagement,
  });
  registerConsoleRpcRoute({
    http,
    base,
    consoleRuntime,
    projectRoot,
    hub: eventHub,
    pluginLifecycleFile,
    pluginLifecycleStore,
    configuration,
    pluginManagement,
    im,
    onRestart,
    ...(options.observeFileSave ? { observeFileSave: options.observeFileSave } : {}),
    databaseHost,
    scheduleHost,
    snapshots,
    ...(options.hostConsoleRpc ? { hostConsoleRpc: options.hostConsoleRpc } : {}),
    ...(options.consoleIam ? { consoleIam: options.consoleIam } : {}),
    ...(options.featureStores ? { featureStores: options.featureStores } : {}),
    ...(options.agentInsights ? { agentInsights: options.agentInsights } : {}),
    ...(options.runtimeFailures ? { runtimeFailures: options.runtimeFailures } : {}),
    ...(options.speechIssues ? { speechIssues: options.speechIssues } : {}),
  });
  registerConsoleEventRoutes({ http, base, consoleRuntime, hub: eventHub });
  registerAgentConsoleRoutes({ http, base, snapshots, projectRoot, ...(im ? { im } : {}) });
}

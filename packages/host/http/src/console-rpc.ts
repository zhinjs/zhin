import type { AuthScope } from './token-registry.js';
import type { DatabaseHostConsole } from '@zhin.js/kernel';
import {
  CONFIG_PATCH_LIMITS,
  CONFIG_RPC,
  CONSOLE_UNKNOWN_RPC_CODE,
  grantsAllow,
  type ConsoleConfigPatchRequest,
  type ConsoleConfigPatchResult,
  type ConsoleConfigProjectPatchResult,
  type ConsoleConfigSource,
  type ConsoleConfigExplanation,
  type ConsoleEndpointSummary,
} from '@zhin.js/console';
import { authorizeConsoleRpc, principalAllows, type ConsolePrincipal } from './access-control.js';
import { isRuntimeConsoleRpcType } from './console-rpc-types.js';
import { dispatchExtendedConsoleRpc, type ConsoleRpcExtendedCtx } from './console-rpc-extended/index.js';
import { dispatchPluginConsoleRpc } from './console-plugin-rpc.js';
import {
  configurationSaveMessage,
  dispatchHostResourceConsoleRpc,
  invalidProjectPatchOperations,
} from './console-rpc-handlers.js';

/**
 * Stable code for a runtime that provides no Workroom Catalog (#1250 workroom-catalog-raw-error):
 * the Console explains it instead of showing the developer text.
 */
const WORKROOM_CATALOG_UNAVAILABLE_CODE = 'workroom_catalog_unavailable' as const;


/**
 * Console RPC 请求结构：未锚定 endpoint 的会话地址（结构对齐
 * `Omit<ConversationRef,'endpoint'>`；host/http 架构分层不允许依赖
 * `@zhin.js/im`，故本地结构化声明，endpoint 由 ImRuntime 锚定）。
 */
export interface ConversationAddress {
  readonly kind: 'private' | 'group' | 'channel';
  readonly id: string;
  readonly parent?: Readonly<{
    readonly kind: 'group' | 'channel';
    readonly id: string;
  }>;
  readonly threadId?: string;
}

export type RuntimeConsoleRpcMessage = {
  readonly type?: unknown;
  readonly requestId?: unknown;
  readonly [key: string]: unknown;
};

export type RuntimeConsoleRpcReply = Record<string, unknown>;

export interface PluginInstallPlan {
  readonly projectRevision?: string;
  readonly configurationRevision?: string | null;
  readonly packageName: string;
  readonly instanceKey: string;
  readonly alreadyDeclared: boolean;
  readonly alreadyInstalled: boolean;
  readonly restartRequired: boolean;
  readonly changes: Readonly<{
    readonly packageManifest: 'unchanged' | 'add-plugin';
    readonly config: 'unchanged' | 'create-entry' | 'schema-required';
  }>;
  readonly warnings: readonly string[];
}

export interface PluginUninstallPlan {
  readonly projectRevision?: string;
  readonly configurationRevision?: string | null;
  readonly packageName: string;
  readonly instanceKey: string;
  readonly installed: boolean;
  readonly declared: boolean;
  readonly hasConfig: boolean;
  readonly restartRequired: boolean;
}

export interface PluginUpdatePlan {
  readonly projectRevision?: string;
  readonly configurationRevision?: string | null;
  readonly packageName: string;
  readonly instanceKey: string;
  readonly currentVersion: string | null;
  readonly targetVersion: string;
  readonly installed: boolean;
  readonly declared: boolean;
  readonly alreadyCurrent: boolean;
  readonly restartRequired: boolean;
}

export interface PluginManagementState {
  readonly packageName: string;
  readonly instanceKey: string;
  readonly installed: boolean;
  readonly plugin: boolean;
  readonly declared: boolean;
  readonly version: string | null;
  readonly revision: string | null;
  readonly projectRevision: string;
  /**
   * `unknown`: a declared, enabled instance read without a running-instance snapshot (no instance
   * reached, or it has not reported a generation yet), so publication cannot be judged; see
   * {@link statusReason}. Never reported as `pending-restart` on that basis (#1250 第 39 批).
   */
  readonly status: 'not-installed' | 'installed' | 'declared' | 'missing-config' | 'pending-restart' | 'enabled' | 'degraded' | 'unknown';
  /** Why the status is `unknown` (plain text for people). */
  readonly statusReason?: string;
  readonly dependencies: 'unchecked' | 'passed' | 'failed';
  readonly validation: PluginConfigValidation | null;
  readonly generation: number | null;
  readonly published: boolean;
  readonly readiness: 'unknown' | 'ready' | 'pending' | 'degraded';
  readonly restartRequired: boolean;
  readonly disabled: boolean;
  readonly issues: readonly string[];
  /** Publication is never proof of a successful business action. */
  readonly verification: 'not-configured' | 'available';
}

export interface PluginVerificationPlan {
  readonly packageName: string;
  readonly instanceKey: string;
  readonly generation: number | null;
  readonly projectRevision: string;
  readonly checkRevision: string;
  readonly checks: readonly import('@zhin.js/kernel').PluginVerificationCheck[];
}

export interface PluginVerificationResult {
  readonly packageName: string;
  readonly instanceKey: string;
  readonly checkId: string;
  readonly generation: number | null;
  readonly current: boolean;
  readonly status: 'passed' | 'failed' | 'not-configured';
  readonly scope: 'local' | 'platform' | null;
  readonly summary: string;
  readonly summaryI18n?: import('@zhin.js/kernel').PluginVerificationOutcome['summaryI18n'];
  readonly evidence: readonly string[];
  readonly evidenceI18n?: import('@zhin.js/kernel').PluginVerificationOutcome['evidenceI18n'];
}

/** `inspect` options. `dependencies: 'skip'` leaves the project-wide graph check out (`dependencies: 'unchecked'`). */
export interface PluginInspectOptions {
  readonly dependencies?: 'check' | 'skip';
}

/** Result of the project-wide dependency graph check (the same check `inspect` runs per plugin). */
export type PluginDependencyCheck =
  | { readonly status: 'passed' }
  | { readonly status: 'failed'; readonly error: string };

export interface PluginManagementPort {
  explainConfiguration?(instanceKey: string, expectedRevision: string): Promise<ConsoleConfigExplanation>;
  inspect?(packageName: string, options?: PluginInspectOptions): Promise<PluginManagementState>;
  /** Runs the project-wide dependency graph check once, for callers that inspect many plugins. */
  checkDependencies?(): Promise<PluginDependencyCheck>;
  apply?(packageName: string, expectedProjectRevision?: string): Promise<{ readonly requested: boolean; readonly state: PluginManagementState }>;
  verificationPlan?(packageName: string): Promise<PluginVerificationPlan>;
  verify?(packageName: string, checkId: string, expectedGeneration: number | null, expectedProjectRevision: string, expectedCheckRevision: string): Promise<PluginVerificationResult>;
  planInstall(packageName: string): Promise<PluginInstallPlan>;
  planUninstall?(packageName: string): Promise<PluginUninstallPlan>;
  planUpdate?(packageName: string, targetVersion: string): Promise<PluginUpdatePlan>;
}

export interface PluginConfigValidation {
  /** False means only environment-reference checks ran; Runtime must validate TS-only declarations. */
  readonly schemaAvailable?: boolean;
  readonly valid: boolean;
  readonly errors: readonly { readonly path: string; readonly message: string }[];
  readonly missingEnv: readonly string[];
}

/** What a `files:save` did to the running instance (part of its reply). */
export interface RuntimeProjectFileSaveEffect {
  /** The running instance keeps what it loaded before until it is restarted. */
  readonly restartRequired: boolean;
  /** `invalid`: the saved file does not validate, so a restart would not load it either. */
  readonly applicationError?: 'invalid';
}

export type RuntimeConsolePage = {
  readonly id: string;
  readonly localName: string;
  readonly title: string;
  readonly route: string;
  readonly module: string;
  readonly order: number;
  readonly hash: string;
};

export type RuntimeConsoleRpcContext = {
  readonly authScope: AuthScope;
  /**
   * Caller principal. When set, every message is checked against the ADR 0049 permission map
   * before dispatch (defence in depth; the route also checks).
   */
  readonly principal?: ConsolePrincipal;
  listPages(): Promise<readonly RuntimeConsolePage[]>;
  /** Optional project config accessors for read-only config RPCs. */
  readConfigSource?(): Promise<ConsoleConfigSource>;
  readConfigDocument?(): Promise<Record<string, unknown>>;
  /** Full-scope, revision-checked replacement of the active Root config source. */
  replaceConfigSource?(
    source: string,
    expectedRevision: string,
  ): Promise<{ readonly revision: string; readonly restartRequired: boolean } & import('@zhin.js/console').ConsoleConfigApplicationStatus>;
  /**
   * Full-scope write: set `document[pluginName] = data` and persist.
   * Returns whether a process restart is required.
   */
  setConfigKey?(pluginName: string, data: unknown): Promise<{ restartRequired: boolean } & import('@zhin.js/console').ConsoleConfigApplicationStatus>;
  /**
   * Full-scope, path-allowlisted and revision-checked write (`config:patch`).
   * Scope and schema checks belong to the implementation; scope violations throw.
   */
  patchConfig?(request: ConsoleConfigPatchRequest): Promise<ConsoleConfigPatchResult>;
  /** Full-scope, revision-checked project administration, distinct from page allowlists. */
  patchProjectConfig?(request: Omit<ConsoleConfigPatchRequest, 'instanceKey'>): Promise<ConsoleConfigProjectPatchResult>;
  /** Full-scope project read (`config:get-project`); masked unless `reveal`. */
  readProjectConfig?(request: import('@zhin.js/console').ConsoleConfigProjectReadRequest): Promise<import('@zhin.js/console').ConsoleConfigProjectRead>;
  applyConfig?(expectedRevision: string): Promise<import('@zhin.js/console').ConsoleConfigApplyResult>;
  /** Read-only install planning shared by Console Web and CLI surfaces. */
  pluginManagement?: PluginManagementPort;
  validatePluginConfig?(pluginName: string, data: unknown): Promise<PluginConfigValidation>;
  diagnosePlugin?(pluginName: string): Promise<unknown>;
  /** Atomic, revision-checked runtime Workroom Catalog read/write. */
  readWorkroomCatalog?(): Promise<Readonly<{
    agents: Readonly<Record<string, unknown>>;
    workrooms: Readonly<Record<string, unknown>>;
    revision: string;
    /** Principal bound to the authenticated Console token, never caller supplied. */
    principalId?: string;
  }>>;
  setWorkroomCatalog?(
    workrooms: unknown,
    expectedRevision: string,
  ): Promise<Readonly<{ revision: string; restartRequired: boolean }>>;
  /** Project file manager (allowlisted paths under project root). */
  listProjectFiles?(): Promise<readonly unknown[]>;
  /** One allowed directory's subtree (`files:tree` with `path`); `null` when not an allowed directory. */
  listProjectDirectory?(dirPath: string): Promise<readonly unknown[] | null>;
  /** Bounded file-name search across allowed paths (`files:tree` with `query`). */
  searchProjectFiles?(query: string): Promise<Readonly<{ matches: readonly unknown[]; truncated: boolean }>>;
  readProjectFile?(filePath: string): Promise<{ content: string; size: number }>;
  /** May say what the save did to the running instance; `files:save` passes it on. */
  saveProjectFile?(filePath: string, content: string): Promise<RuntimeProjectFileSaveEffect | void>;
  listEnvFiles?(): Promise<readonly { name: string; exists: boolean }[]>;
  /**
   * @deprecated Not used any more: `env:get` answers {@link readEnvFileView} only, so the file as
   * written never reaches the Console (issue #1250).
   */
  readEnvFile?(filename: string): Promise<string>;
  /** @deprecated Not used any more: `env:save` writes through {@link updateEnvVariables} / {@link replaceEnvFile}. */
  writeEnvFile?(filename: string, content: string): Promise<void>;
  /** `env:get`: masked view (key names, masks, lengths; comments and blank lines in place). */
  readEnvFileView?(filename: string): Promise<import('@zhin.js/console').ConsoleEnvFileView>;
  /** `env:reveal`: one variable as written. The route requires `ops.env.write` + `ops.env.read` and audits. */
  revealEnvVariable?(filename: string, key: string): Promise<import('@zhin.js/console').ConsoleEnvRevealResult>;
  /** `env:save { changes }`: validates and writes only the named keys (mask placeholders refused). */
  updateEnvVariables?(filename: string, changes: unknown): Promise<{ readonly changed: readonly string[] }>;
  /** `env:save { content, mode: 'replace' }`: whole file; refused when it holds mask placeholders. */
  replaceEnvFile?(filename: string, content: string): Promise<void>;
  /** Optional schema accessors (plugin schema.json / Runtime schema registry). */
  getSchema?(pluginName?: string): Promise<unknown>;
  getAllSchemas?(): Promise<Record<string, unknown>>;
  /** Optional Adapter endpoint Console surface (Sandbox / Remote Console). */
  listEndpoints?(): Promise<readonly ConsoleEndpointSummary[]>;
  getEndpoint?(adapter: string, endpointKey: string): Promise<ConsoleEndpointSummary | null>;
  sendEndpointMessage?(input: RuntimeEndpointSendInput): Promise<{ messageId: string }>;
  /** Recall (withdraw) a message of the account; the platform decides who may and until when. */
  recallEndpointMessage?(input: RuntimeEndpointMessageAtInput): Promise<void>;
  /** Add an emoji reaction (回应) to a message of the account. */
  reactEndpointMessage?(input: RuntimeEndpointMessageAtInput & { readonly emoji: string }): Promise<void>;
  resolveEndpointForward?(input: RuntimeEndpointResolveForwardInput): Promise<RuntimeEndpointResolveForwardResult>;
  proxyEndpointMedia?(input: RuntimeEndpointProxyMediaInput): Promise<RuntimeEndpointProxyMediaResult>;
  /** Optional Database host surface (CLI wires DatabaseHost from plugin-runtime). */
  dbInfo?(): Promise<RuntimeDatabaseInfo> | RuntimeDatabaseInfo;
  dbTables?(): Promise<readonly string[]> | readonly string[];
  database?: DatabaseHostConsole;
  /** Full-scope: request process restart (CLI daemon watches exit code). */
  requestRestart?(): Promise<void> | void;
  /**
   * Optional console event sink (`/api/events` SSE fan-out). Called after
   * successful mutations: `config:updated` / `system:restarting`.
   */
  publishEvent?(type: string, data: unknown): void;
  /** Extended RPC surface（cron/schedule、endpoint 社交/inbox），fullScope 由 authScope 推导。 */
  extended?: Omit<ConsoleRpcExtendedCtx, 'fullScope'>;
};

export type RuntimeDatabaseInfo = {
  readonly dialect: string | null;
  readonly connected: boolean;
  readonly tables: number;
};

export type RuntimeEndpointSendInput = {
  readonly adapter: string;
  readonly endpointKey: string;
  readonly conversation: ConversationAddress;
  readonly content: unknown;
  /** Quote-reply this platform message (only where the Endpoint declares `messaging.quote`). */
  readonly replyTo?: Readonly<{ messageId: string }>;
};

/** A message of an account, addressed like a send (`endpoint.recall_message` / `endpoint.react_message`). */
export type RuntimeEndpointMessageAtInput = {
  readonly adapter: string;
  readonly endpointKey: string;
  readonly conversation: ConversationAddress;
  readonly messageId: string;
};

export type RuntimeEndpointResolveForwardInput = {
  readonly adapter: string;
  readonly endpointKey: string;
  readonly forwardId: string;
  readonly sceneType?: string;
  readonly sceneId?: string;
};

export type RuntimeResolvedForwardEntry = {
  readonly senderId?: string;
  readonly senderName?: string;
  readonly timestamp?: number;
  readonly text?: string;
  readonly segments: readonly Record<string, unknown>[];
};

export type RuntimeEndpointResolveForwardResult = {
  readonly forwardId: string;
  readonly entries: readonly RuntimeResolvedForwardEntry[];
};

export type RuntimeEndpointProxyMediaInput = import('@zhin.js/console').ConsoleProxyMediaRequest;

export type RuntimeEndpointProxyMediaResult = import('@zhin.js/console').ConsoleProxyMediaResult;

export function pickRpcReply(
  message: RuntimeConsoleRpcMessage,
  payloads: readonly RuntimeConsoleRpcReply[],
): RuntimeConsoleRpcReply | null {
  const requestId = message.requestId;
  return (
    (requestId != null ? payloads.find((payload) => payload.requestId === requestId) : undefined)
    ?? payloads[payloads.length - 1]
    ?? null
  );
}

/**
 * The Endpoint a principal was admitted for when only an adapter / endpoint-scoped grant covers the
 * call (B-1): handlers must then stay inside it. `undefined` when a global grant covers it.
 */
function scopedAuthorizedEndpoint(
  principal: ConsolePrincipal,
  decision: Extract<ReturnType<typeof authorizeConsoleRpc>, { allowed: true }>,
): ConsoleRpcExtendedCtx['authorizedEndpoint'] {
  if (principal.kind === 'bootstrap' || !decision.permission || !decision.rule) return undefined;
  if (grantsAllow(principal.grants, decision.permission)) return undefined;
  const target = decision.rule.target;
  if (target.kind !== 'endpoint') return undefined;
  return Object.freeze({ adapter: target.adapter, endpointKey: target.endpoint });
}

export async function dispatchRuntimeConsoleRpc(
  message: RuntimeConsoleRpcMessage,
  ctx: RuntimeConsoleRpcContext,
): Promise<RuntimeConsoleRpcReply[]> {
  const payloads: RuntimeConsoleRpcReply[] = [];
  const emit = (payload: RuntimeConsoleRpcReply) => {
    payloads.push(payload);
  };
  const type = String(message.type ?? '');
  const requestId = message.requestId as number | string | undefined;

  let authorizedEndpoint: ConsoleRpcExtendedCtx['authorizedEndpoint'];
  let canOperateEndpoint: ConsoleRpcExtendedCtx['canOperateEndpoint'];
  if (ctx.principal) {
    const principal = ctx.principal;
    const decision = authorizeConsoleRpc(principal, message as Record<string, unknown>, { registered: isRuntimeConsoleRpcType });
    if (!decision.allowed) {
      emit({ requestId, error: decision.error, code: decision.code, ...(decision.reason ? { reason: decision.reason } : {}) });
      return payloads;
    }
    authorizedEndpoint = scopedAuthorizedEndpoint(principal, decision);
    // Same grant check the map applies to `login.submit` for that Endpoint (ADR 0058 §8).
    canOperateEndpoint = (adapter, endpointKey) => principalAllows(
      principal, 'endpoint.operate', Object.freeze({ kind: 'endpoint', adapter, endpoint: endpointKey }),
    );
  }

  // Extended RPC surface (cron/schedule、endpoint 社交/inbox)
  if (ctx.extended) {
    const extended = await dispatchExtendedConsoleRpc(
      type,
      message as Record<string, unknown>,
      {
        ...ctx.extended,
        fullScope: ctx.authScope === 'full',
        ...(authorizedEndpoint ? { authorizedEndpoint } : {}),
        ...(canOperateEndpoint ? { canOperateEndpoint } : {}),
      },
    );
    if (extended !== undefined) {
      emit('error' in extended
        ? { requestId, error: extended.error, ...(extended.code ? { code: extended.code } : {}), ...(extended.data !== undefined ? { data: extended.data } : {}) }
        : { requestId, data: extended.data });
      return payloads;
    }
  }

  const pluginReply = await dispatchPluginConsoleRpc(type, message, ctx);
  if (pluginReply !== undefined) {
    emit(pluginReply);
    return payloads;
  }

  switch (type) {
    case 'ping':
      emit({ type: 'pong', requestId });
      return payloads;
    case 'entries:get': {
      const pages = await ctx.listPages();
      emit({
        requestId,
        data: pages.map((page) => Object.freeze({
          id: page.localName,
          module: page.module,
          order: page.order,
          enabled: true,
          meta: Object.freeze({ name: page.title }),
          route: page.route,
          hash: page.hash,
        })),
      });
      return payloads;
    }
    case 'pages:list': {
      const pages = await ctx.listPages();
      emit({ requestId, data: pages });
      return payloads;
    }
    case CONFIG_RPC.EXPLAIN: {
      if (ctx.authScope !== 'full') { emit({ requestId, error: 'Full scope required' }); return payloads; }
      const { instanceKey, expectedRevision } = message;
      if (typeof instanceKey !== 'string' || instanceKey.length > 128 || !/^[a-z0-9][a-z0-9-]*$/u.test(instanceKey)
        || typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedRevision)) {
        emit({ requestId, error: '精确 instanceKey 与已读取的 expectedRevision 必填' }); return payloads;
      }
      if (!ctx.pluginManagement?.explainConfiguration) { emit({ requestId, error: '配置解释尚未配置' }); return payloads; }
      try { emit({ requestId, data: await ctx.pluginManagement.explainConfiguration(instanceKey, expectedRevision) }); }
      catch { emit({ requestId, error: '配置解释未确认，请重新读取文件版本与当前运行状态；原配置未改动。' }); }
      return payloads;
    }
    case CONFIG_RPC.GET_SOURCE: {
      try {
        const config: ConsoleConfigSource = ctx.readConfigSource
          ? await ctx.readConfigSource()
          : { source: '', format: 'yaml', revision: '', configKeys: [] };
        emit({ requestId, data: config });
      } catch (error) {
        emit({
          requestId,
          error: `Failed to read config: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return payloads;
    }
    case CONFIG_RPC.GET_ALL: {
      try {
        const document = ctx.readConfigDocument ? await ctx.readConfigDocument() : {};
        emit({ requestId, data: document });
      } catch (error) {
        emit({
          requestId,
          error: `Failed to read config: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return payloads;
    }
    case CONFIG_RPC.GET: {
      try {
        const key = String(message.pluginName ?? '');
        const document = ctx.readConfigDocument ? await ctx.readConfigDocument() : {};
        emit({ requestId, data: key ? document[key] : document });
      } catch (error) {
        emit({
          requestId,
          error: `Failed to read config: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return payloads;
    }
    case 'workrooms:get': {
      try {
        if (!ctx.readWorkroomCatalog) {
          emit({ requestId, error: 'Workroom Catalog read is not configured', code: WORKROOM_CATALOG_UNAVAILABLE_CODE });
          return payloads;
        }
        emit({ requestId, data: await ctx.readWorkroomCatalog() });
      } catch (error) {
        emit({ requestId, error: error instanceof Error ? error.message : String(error) });
      }
      return payloads;
    }
    case 'workrooms:set': {
      try {
        if (!ctx.setWorkroomCatalog) {
          emit({ requestId, error: 'Workroom Catalog write is not configured', code: WORKROOM_CATALOG_UNAVAILABLE_CODE });
          return payloads;
        }
        const expectedRevision = typeof message.expectedRevision === 'string'
          ? message.expectedRevision
          : '';
        if (!/^[a-f0-9]{64}$/u.test(expectedRevision)) {
          emit({ requestId, error: 'expectedRevision is required' });
          return payloads;
        }
        const result = await ctx.setWorkroomCatalog(message.data, expectedRevision);
        ctx.publishEvent?.('workrooms:updated', { revision: result.revision });
        emit({ requestId, data: { success: true, ...result } });
      } catch (error) {
        emit({ requestId, error: error instanceof Error ? error.message : String(error) });
      }
      return payloads;
    }
    case CONFIG_RPC.APPLY: {
      if (ctx.authScope !== 'full') { emit({ requestId, error: 'Full Console scope is required' }); return payloads; }
      if (typeof message.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(message.expectedRevision)) {
        emit({ requestId, error: 'expectedRevision is required' }); return payloads;
      }
      if (!ctx.applyConfig) { emit({ requestId, error: 'Config application is not configured' }); return payloads; }
      try {
        const result = await ctx.applyConfig(message.expectedRevision);
        emit({ requestId, data: result });
      } catch {
        // Source reads can fail before an operation is admitted. Do not echo a
        // YAML parser's source excerpt or turn unavailable evidence into success.
        emit({ requestId, error: 'Configuration application is unavailable; read the source and runtime status before retrying' });
      }
      return payloads;
    }
    case CONFIG_RPC.REPLACE_SOURCE: {
      try {
        const source = message.source;
        const expectedRevision = message.expectedRevision;
        if (typeof source !== 'string') {
          emit({ requestId, error: 'source field is required' });
          return payloads;
        }
        if (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedRevision)) {
          emit({ requestId, error: 'expectedRevision is required' });
          return payloads;
        }
        if (!ctx.replaceConfigSource) {
          emit({ requestId, error: 'Config write is not configured' });
          return payloads;
        }
        const result = await ctx.replaceConfigSource(source, expectedRevision);
        ctx.publishEvent?.('config:updated', { pluginName: null, keys: [] });
        emit({
          requestId,
          data: {
            success: true,
            ...result,
            message: configurationSaveMessage(result),
          },
        });
      } catch (error) {
        emit({
          requestId,
          error: `Failed to save config: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return payloads;
    }
    case CONFIG_RPC.GET_PROJECT: {
      if (ctx.authScope !== 'full') { emit({ requestId, error: 'Full scope required' }); return payloads; }
      const { path, reveal } = message;
      if (path !== undefined && (!Array.isArray(path) || path.length > CONFIG_PATCH_LIMITS.maxPathDepth
        || path.some(segment => typeof segment !== 'string' || !segment || segment.length > CONFIG_PATCH_LIMITS.maxSegmentLength))) {
        emit({ requestId, error: 'path 必须是非空字符串数组' });
        return payloads;
      }
      if (reveal !== undefined && typeof reveal !== 'boolean') { emit({ requestId, error: 'reveal 必须是布尔值' }); return payloads; }
      if (!ctx.readProjectConfig) { emit({ requestId, error: 'Config project read is not configured' }); return payloads; }
      try {
        emit({ requestId, data: await ctx.readProjectConfig({ path: (path ?? []) as string[], reveal: reveal === true }) });
      } catch {
        // Parser/IO messages can quote document source (and therefore secrets): never echo them.
        emit({ requestId, error: 'Configuration read is unavailable; read the project file locally to diagnose it' });
      }
      return payloads;
    }
    case CONFIG_RPC.PATCH_PROJECT:
    case CONFIG_RPC.PATCH: {
      if (ctx.authScope !== 'full') { emit({ requestId, error: 'Full scope required' }); return payloads; }
      const projectPatch = message.type === CONFIG_RPC.PATCH_PROJECT;
      const { instanceKey, expectedRevision, patches, secretStorage } = message;
      if (secretStorage !== undefined && secretStorage !== 'env' && secretStorage !== 'plain') {
        emit({ requestId, error: 'secretStorage 只能是 env 或 plain' });
        return payloads;
      }
      if (projectPatch && instanceKey !== undefined) {
        emit({ requestId, error: 'Project patches must not specify instanceKey' });
        return payloads;
      }
      if (instanceKey !== undefined && (typeof instanceKey !== 'string' || !instanceKey || instanceKey.length > 128)) {
        emit({ requestId, error: 'instanceKey 必须是插件实例名，或省略以使用 Host 白名单' });
        return payloads;
      }
      if (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedRevision)) {
        emit({ requestId, error: 'expectedRevision is required' });
        return payloads;
      }
      if (!Array.isArray(patches)) {
        emit({ requestId, error: 'patches 必须是数组' });
        return payloads;
      }
      if (projectPatch) {
        const invalid = invalidProjectPatchOperations(patches);
        if (invalid) { emit({ requestId, error: invalid }); return payloads; }
      }
      const patch = projectPatch ? ctx.patchProjectConfig : ctx.patchConfig;
      if (!patch) {
        emit({ requestId, error: 'Config patch is not configured' });
        return payloads;
      }
      let result: Awaited<ReturnType<typeof patch>>;
      try {
        result = await patch.call(ctx, {
          ...(instanceKey === undefined ? {} : { instanceKey }),
          expectedRevision,
          patches,
          ...(secretStorage === undefined ? {} : { secretStorage }),
        });
      } catch (error) {
        emit({
          requestId,
          error: `Failed to patch config: ${error instanceof Error ? error.message : String(error)}`,
        });
        return payloads;
      }
      if (result.status === 'saved') {
        // The write has committed: a notification failure must not turn the receipt into a rejection.
        try {
          ctx.publishEvent?.('config:updated', {
            pluginName: instanceKey ?? null,
            keys: [...new Set(result.paths.map(path => path[0]))],
            paths: result.paths,
            revision: result.revision,
          });
        } catch { /* subscribers resynchronise from the next read */ }
      }
      emit({ requestId, data: result });
      return payloads;
    }
    case CONFIG_RPC.SET: {
      try {
        const pluginName = message.pluginName;
        if (typeof pluginName !== 'string' || !pluginName) {
          emit({ requestId, error: 'Plugin name is required' });
          return payloads;
        }
        if (!ctx.setConfigKey) {
          emit({ requestId, error: 'Config write is not configured' });
          return payloads;
        }
        if (ctx.validatePluginConfig) {
          const validation = await ctx.validatePluginConfig(pluginName, message.data);
          if (!validation.valid) {
            emit({
              requestId,
              error: '配置校验失败',
              data: validation,
            });
            return payloads;
          }
        }
        const result = await ctx.setConfigKey(pluginName, message.data);
        ctx.publishEvent?.('config:updated', {
          pluginName,
          keys: message.data && typeof message.data === 'object' && !Array.isArray(message.data)
            ? Object.keys(message.data as Record<string, unknown>)
            : [],
        });
        emit({
          requestId,
          data: {
            success: true,
            ...result,
            reloaded: false,
            message: configurationSaveMessage(result),
          },
        });
      } catch (error) {
        const code = error instanceof Error && 'code' in error && error.code === 'env-write-required' ? { code: 'env-write-required' } : {};
        emit({
          requestId,
          error: `Failed to set config: ${error instanceof Error ? error.message : String(error)}`,
          ...code,
        });
      }
      return payloads;
    }
    default: {
      if (await dispatchHostResourceConsoleRpc(type, message, ctx, requestId, payloads)) {
        return payloads;
      }
      if (type.startsWith('db:')) {
        emit({
          requestId,
          error: 'Database RPC is not available on Plugin Runtime Host yet',
        });
        return payloads;
      }
      emit({ requestId, error: `Unknown RPC type: ${type.slice(0, 64) || '<empty>'}`, code: CONSOLE_UNKNOWN_RPC_CODE });
      return payloads;
    }
  }
}

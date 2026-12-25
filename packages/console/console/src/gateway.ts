/**
 * Management gateway RPC (ADR 0054 §4 / §5): `gateway.packages.*` dependency transactions and
 * `gateway.instance.*` lifecycle. Handled by the gateway process itself, never by the instance.
 *
 * Must not import from `./index.js` (the barrel re-exports it) or `./permissions.js` (which
 * imports this module), so permissions are spelled as literals; tests assert they are known.
 */

import type { ConsoleProcessSample } from './status.js';

export const GATEWAY_PACKAGES_RPC = Object.freeze({
  LIST: 'gateway.packages.list',
  PLAN: 'gateway.packages.plan',
  INSTALL: 'gateway.packages.install',
  UNINSTALL: 'gateway.packages.uninstall',
  UPDATE: 'gateway.packages.update',
  /** Re-run the package manager's install on the current manifests, then restart (zhinjs/console#64 「重载依赖」). */
  REINSTALL: 'gateway.packages.reinstall',
} as const);

export const GATEWAY_INSTANCE_RPC = Object.freeze({
  STATUS: 'gateway.instance.status',
  START: 'gateway.instance.start',
  STOP: 'gateway.instance.stop',
  RESTART: 'gateway.instance.restart',
  LOGS: 'gateway.instance.logs',
} as const);

/** Plugin declarations written by the gateway (ADR 0053 §2 step 4, ADR 0054 §4). */
export const GATEWAY_PLUGINS_RPC = Object.freeze({
  DECLARE: 'gateway.plugins.declare',
  ENABLE: 'gateway.plugins.enable',
  DISABLE: 'gateway.plugins.disable',
} as const);

/**
 * Read-only version check (zhinjs/console#64): installed vs. published versions of the Zhin
 * packages. The Console only shows it; framework upgrades stay with `zhin migrate` (ADR 0062).
 */
export const GATEWAY_VERSION_RPC = Object.freeze({
  CHECK: 'gateway.version.check',
} as const);

export const GATEWAY_RPC = Object.freeze({ ...GATEWAY_PACKAGES_RPC, ...GATEWAY_INSTANCE_RPC, ...GATEWAY_PLUGINS_RPC, ...GATEWAY_VERSION_RPC });

export type GatewayRpcType = (typeof GATEWAY_RPC)[keyof typeof GATEWAY_RPC];

/**
 * Required permission per gateway RPC. Package plans and mutations need `plugin.manage`
 * (ADR 0054 §4; the bootstrap token may still install database drivers, ADR 0053 §3); listing is
 * a read (`feature.view`). Instance `status` / `logs` need `status.view`, the rest `ops.restart` (§5).
 * The version check is a status read (`status.view`).
 */
export const GATEWAY_RPC_PERMISSIONS = Object.freeze({
  'gateway.packages.list': 'feature.view',
  'gateway.packages.plan': 'plugin.manage',
  'gateway.packages.install': 'plugin.manage',
  'gateway.packages.uninstall': 'plugin.manage',
  'gateway.packages.update': 'plugin.manage',
  'gateway.packages.reinstall': 'plugin.manage',
  'gateway.instance.status': 'status.view',
  'gateway.instance.logs': 'status.view',
  'gateway.instance.start': 'ops.restart',
  'gateway.instance.stop': 'ops.restart',
  'gateway.instance.restart': 'ops.restart',
  'gateway.plugins.declare': 'plugin.manage',
  'gateway.plugins.enable': 'plugin.manage',
  'gateway.plugins.disable': 'plugin.manage',
  'gateway.version.check': 'status.view',
} as const satisfies Readonly<Record<GatewayRpcType, string>>);

/**
 * SSE event type of package transaction progress (`data`: a {@link GatewayPackageEvent}). The
 * gateway merges it into the Console event stream (`GET {base}/events`, also while the instance
 * is stopped) and serves it alone on {@link GATEWAY_PACKAGES_PROGRESS_PATH}.
 */
export const GATEWAY_PACKAGES_PROGRESS = 'gateway.packages.progress' as const;

/** `GET {base}` + this: SSE of package progress only (`plugin.manage`). */
export const GATEWAY_PACKAGES_PROGRESS_PATH = '/gateway/packages/progress' as const;

// ---- gateway.packages.* ----

export type GatewayPackageOperation = 'install' | 'uninstall' | 'update';

/**
 * Every gateway transaction: package operations plus the configuration-only plugin operations
 * `declare` (`gateway.plugins.declare`) and `enable` / `disable` (`gateway.plugins.enable|disable`),
 * and `reinstall` (`gateway.packages.reinstall`: the manager's install on the current manifests,
 * owner only, like updating every dependency).
 */
export type GatewayTransactionOperation = GatewayPackageOperation | 'declare' | 'enable' | 'disable' | 'reinstall';

/**
 * Where an authorized package came from: an allowlist catalog, any npm name (owners only), or a
 * project-local plugin directory (`./plugins/x`, owners only; `enable` / `disable` only).
 */
export type GatewayPackageSource = 'database-driver' | 'adapter' | 'ai' | 'market' | 'npm' | 'local';

export interface GatewayPackagesInstallRequest {
  /** `name` or `name@<semver range | dist-tag>`; 1–32 entries. */
  readonly packages: readonly string[];
  /** Declare installed plugins in the root config (default true; plain dependencies are never declared). */
  readonly enable?: boolean;
  /** Start the instance afterwards even when it was stopped before (default: only if it was running). */
  readonly startInstance?: boolean;
}

/**
 * `gateway.plugins.declare`: declare an installed plugin package as `plugins.<instanceKey>` with
 * its first configuration, validated against the plugin's schema, written atomically, then the
 * instance restarted (rolled back when it does not come up). Refused when the instance key is
 * already declared — change a declared plugin's configuration with `config:patch-project`.
 */
export interface GatewayPluginsDeclareRequest {
  /** Installed plugin package name (a production dependency), without a version. */
  readonly package: string;
  /** Default: derived from the package name (`@zhin.js/adapter-sandbox` → `sandbox`). */
  readonly instanceKey?: string;
  /** The instance's configuration section (`<instanceKey>:`); default `{}`. */
  readonly config?: Readonly<Record<string, unknown>>;
  readonly startInstance?: boolean;
}

/**
 * `gateway.plugins.enable` / `gateway.plugins.disable`: remove the declared instance from, or add
 * it to, `disable_plugins` in the root configuration, then restart the instance (rolled back when
 * it does not come up). Enabling requires an installed plugin package whose configuration passes
 * its schema. Already in the requested state: succeeds without stopping the instance or writing
 * (`plugin.changed: false`).
 */
export interface GatewayPluginsSetEnabledRequest {
  /** A declared instance key, or the package name of a package declared exactly once. */
  readonly plugin: string;
  readonly startInstance?: boolean;
}

/** The instance an `enable` / `disable` transaction toggled. */
export interface GatewayPluginEnablement {
  readonly instanceKey: string;
  readonly packageName: string;
  /** The requested state. */
  readonly enabled: boolean;
  /** False when the instance already was in the requested state (nothing written, instance untouched). */
  readonly changed: boolean;
  /**
   * How a change took effect (zhinjs/zhin#1250; absent from older gateways):
   * - `hot`: applied in the running instance as one generation transaction, no restart;
   * - `restart`: the gateway stopped and started the instance ({@link restartReason} says why);
   * - `none`: nothing was running (written only; applies at the next start) or nothing changed.
   */
  readonly apply?: GatewayPluginApplyMode;
  /** Why the change needed a restart (`apply: 'restart'` only). */
  readonly restartReason?: GatewayPluginRestartReason;
  /** Detail of {@link restartReason} (the plugin's own reason, the failed hot apply, the changed file). */
  readonly restartDetail?: string;
}

export type GatewayPluginApplyMode = 'hot' | 'restart' | 'none';

/**
 * Why an enable / disable fell back to stop → write → start:
 * - `manifest`: the plugin declares `package.json#zhin.toggle: "restart"`;
 * - `native-module`: the plugin ships or depends on a native addon (cannot be unloaded / reloaded in-process);
 * - `dependencies-changed`: dependencies changed on disk since the instance started;
 * - `instance-unsupported`: the running instance cannot apply plugin changes in place (older zhin.js);
 * - `runtime-requires-restart`: the instance's Runtime kept the previous state for a process restart;
 * - `hot-apply-failed`: the in-place generation transaction failed or could not be confirmed.
 */
export type GatewayPluginRestartReason =
  | 'manifest'
  | 'native-module'
  | 'dependencies-changed'
  | 'instance-unsupported'
  | 'runtime-requires-restart'
  | 'hot-apply-failed';

/**
 * An installed plugin left undeclared because its schema requires fields without defaults (or
 * environment variables are missing). Declare it with `gateway.plugins.declare` once configured.
 */
export interface GatewayPluginConfigurationNeed {
  readonly name: string;
  readonly instanceKey: string;
  /** Config paths to fill or fix, relative to the instance section (`endpoints`, `endpoints.0.id`). */
  readonly missing: readonly string[];
  /** Environment variables referenced by defaults that are not set. */
  readonly missingEnv: readonly string[];
}

export interface GatewayPackagesUninstallRequest {
  readonly packages: readonly string[];
  /** Also remove the npm dependency when nothing else references it (default true). */
  readonly removeDependency?: boolean;
  readonly startInstance?: boolean;
}

export interface GatewayPackagesUpdateRequest {
  /** Package names (optionally `name@<exact version>`), or `'all'` (owners only). */
  readonly packages: readonly string[] | 'all';
  readonly startInstance?: boolean;
}

export interface GatewayPackagesPlanRequest {
  readonly operation: GatewayPackageOperation;
  readonly packages: readonly string[] | 'all';
}

export interface GatewayAuthorizedPackage {
  readonly name: string;
  readonly version?: string;
  /** What the package manager receives. */
  readonly spec: string;
  readonly source: GatewayPackageSource;
}

export interface GatewayPackagePlan {
  readonly operation: GatewayPackageOperation;
  /** Empty for `update` of every dependency. */
  readonly packages: readonly GatewayAuthorizedPackage[];
  readonly all: boolean;
  readonly packageManager: string;
  readonly instanceState: GatewayInstanceState | 'unmanaged';
  /** The instance is stopped for the transaction and started again afterwards. */
  readonly restartsInstance: boolean;
}

export interface GatewayInstalledPackage {
  readonly name: string;
  /** Range declared in package.json. */
  readonly range: string;
  readonly dependencyType: 'dependencies' | 'optionalDependencies' | 'devDependencies';
  /** Version found in node_modules; null when missing. */
  readonly installedVersion: string | null;
  /** Allowlist catalog the package belongs to, if any. */
  readonly catalog?: Exclude<GatewayPackageSource, 'npm' | 'local'>;
  /**
   * What the installed package is to Zhin (#1250), from its `package.json#zhin.type`: only `plugin`
   * packages are plugins (adapters are plugins too). `feature` packages (`@zhin.js/tool`, …) and
   * `library` packages (no `zhin` manifest: `ai`, `zod`, `@ai-sdk/*`, …) are ordinary dependencies and
   * must not be listed or counted as plugins. Absent when the package is not installed, or on older gateways.
   */
  readonly kind?: GatewayInstalledPackageKind;
}

export type GatewayInstalledPackageKind = 'plugin' | 'feature' | 'library';

export interface GatewayPackageList {
  readonly packageManager: string;
  readonly packages: readonly GatewayInstalledPackage[];
}

export type GatewayPackagePhase =
  | 'snapshot'
  | 'stop-instance'
  | 'package-manager'
  | 'configure'
  /** Applying a plugin enable / disable in the running instance (no restart, zhinjs/zhin#1250). */
  | 'apply-hot'
  | 'start-instance'
  | 'rollback'
  | 'restore-files'
  | 'reinstall'
  | 'restart-instance'
  | 'done';

export type GatewayPackageTransactionStatus = 'succeeded' | 'rolledBack' | 'rollbackFailed';

export interface GatewayPackageTransactionResult {
  readonly id: string;
  readonly operation: GatewayTransactionOperation;
  readonly packages: readonly GatewayAuthorizedPackage[];
  readonly ok: boolean;
  readonly status: GatewayPackageTransactionStatus;
  /** Phase that failed (set unless `succeeded`). */
  readonly failedPhase?: GatewayPackagePhase;
  /** The original failure. */
  readonly error?: string;
  /**
   * `declare` only: structured validation feedback when the configuration was refused inside
   * the transaction (it changed after the preflight check). Same format as `GatewayRpcErrorDetails`.
   */
  readonly errors?: readonly GatewayValidationIssue[];
  readonly missingEnv?: readonly string[];
  /** Why restoring the project files or reinstalling the old dependencies failed (`rollbackFailed` only). */
  readonly rollbackError?: string;
  /**
   * Why starting the previously running instance again during the rollback failed (`rollbackFailed`
   * only). The restart is attempted even when {@link rollbackError} is set.
   */
  readonly restartError?: string;
  /**
   * pnpm skipped these packages' build scripts (`ERR_PNPM_IGNORED_BUILDS`) while the dependencies
   * themselves were installed: reported as a warning, not as a failure. Empty when pnpm did not
   * name them. Absent when no build was ignored.
   */
  readonly ignoredBuilds?: readonly string[];
  /** Last instance log lines when starting the instance failed. */
  readonly logTail?: readonly string[];
  /**
   * `install` only: plugins installed but not declared because their configuration is incomplete
   * (the transaction still succeeds and the instance stays healthy). Absent when none.
   */
  readonly needsConfiguration?: readonly GatewayPluginConfigurationNeed[];
  /** `enable` / `disable` only (succeeded): the toggled instance. */
  readonly plugin?: GatewayPluginEnablement;
  readonly instance: Readonly<{ before: GatewayInstanceState | 'unmanaged'; after: GatewayInstanceState | 'unmanaged' }>;
  readonly startedAt: number;
  readonly finishedAt: number;
}

export type GatewayPackageEvent =
  | Readonly<{ type: 'start'; id: string; operation: GatewayTransactionOperation; packages: readonly GatewayAuthorizedPackage[] }>
  | Readonly<{ type: 'phase'; id: string; phase: GatewayPackagePhase }>
  | Readonly<{ type: 'output'; id: string; stream: 'stdout' | 'stderr'; chunk: string }>
  | Readonly<{ type: 'result'; id: string; result: GatewayPackageTransactionResult }>;

// ---- gateway.version.check ----

/**
 * One Zhin package of the project (`zhin.js`, `@zhin.js/gateway`, `@zhin.js/console-*`, installed
 * `@zhin.js/*` plugins) compared with the registry the project's npm configuration points to.
 */
export interface GatewayVersionPackage {
  readonly name: string;
  /** Range declared in package.json; null when the package is not a direct dependency (the running gateway). */
  readonly range: string | null;
  /** Version found in node_modules (the running gateway's own version for `@zhin.js/gateway`); null when missing. */
  readonly installed: string | null;
  /** The registry's `latest` dist-tag; null when the registry could not be checked. */
  readonly latest: string | null;
  /** Highest published version within {@link range}; null when unknown or the range is not a semver range. */
  readonly wanted: string | null;
  /** `latest` satisfies the declared range (the dependency update reaches it). */
  readonly latestInRange: boolean;
  /** A version newer than `installed` exists within the declared range (the dependency update applies). */
  readonly updateAvailable: boolean;
  /**
   * `latest` is newer than `installed` but outside the declared range: reaching it changes the
   * range and may need migrations, which only `zhin migrate` does (ADR 0062), never the Console.
   */
  readonly needsMigrate: boolean;
}

/** `gateway.version.check` (`status.view`): answered from a cache (about 6 h); never fails when offline. */
export interface GatewayVersionReport {
  /** Version of the gateway answering. */
  readonly gateway: string | null;
  readonly packages: readonly GatewayVersionPackage[];
  /** When the registry was last queried for this report (ms since epoch). */
  readonly checkedAt: number;
  /** False when no registry query succeeded (offline, timeout): every `latest` is then null. */
  readonly registryReachable: boolean;
  /**
   * True when installed plugins were left out of {@link packages}. `zhin.js`, `@zhin.js/gateway`
   * and `@zhin.js/console-*` are kept.
   */
  readonly truncated: boolean;
  /**
   * True when the check reached its deadline before every package was looked up: those rows have
   * `latest: null` although the registry answered (distinct from {@link registryReachable} false).
   * Optional: gateways before this field omit it.
   */
  readonly incomplete?: boolean;
}

/** The command the Console shows for upgrades that need a range change or migrations (ADR 0062). */
export const GATEWAY_VERSION_MIGRATE_COMMAND = 'npx zhin migrate --dry-run' as const;

// ---- forwarded requests while the instance cannot answer (ADR 0054 §3) ----

/**
 * Error codes of `{base}/…` requests the gateway could not forward. `instance_unavailable` (503,
 * with `Retry-After`): no ready instance, or any forward failure while the supervisor is not
 * `running` (stopping, starting, backoff — e.g. during `zhin restart`); `instance_timeout` (504):
 * a running instance did not answer in time; `instance_error` (502; with `Retry-After` when the
 * bridge was overloaded): the forward to a running instance failed otherwise. Gateway-owned routes (`/auth/*`, `gateway.*`, `iam.*`,
 * `GET /pub/health`) never answer with these.
 */
export const GATEWAY_INSTANCE_ERROR = Object.freeze({
  UNAVAILABLE: 'instance_unavailable',
  TIMEOUT: 'instance_timeout',
  ERROR: 'instance_error',
} as const);

export type GatewayInstanceErrorCode = (typeof GATEWAY_INSTANCE_ERROR)[keyof typeof GATEWAY_INSTANCE_ERROR];

/** Body of a {@link GatewayInstanceErrorCode} response. */
export interface GatewayInstanceErrorReply {
  readonly success: false;
  readonly code: GatewayInstanceErrorCode;
  /**
   * `not-dispatched`: the instance never saw the request (safe to retry). `unknown`: it may have
   * run (timeout, failure mid-request, the instance exiting with the request in flight) — re-read
   * state before retrying a write.
   */
  readonly requestOutcome: 'not-dispatched' | 'unknown';
  /** Supervisor state when the gateway answered (poll `GET /pub/health` or `gateway.instance.status`). */
  readonly state: GatewayInstanceState;
  readonly error: string;
}

/** `GET /pub/health`: unauthenticated gateway liveness plus the instance state; never forwarded. */
export const GATEWAY_HEALTH_PATH = '/pub/health' as const;

export interface GatewayHealth {
  readonly success: true;
  readonly status: 'ok';
  readonly timestamp: string;
  readonly instance: Readonly<{ state: GatewayInstanceState; ready: boolean }>;
  /**
   * Which project this gateway serves: a hash of its canonical project root (`projectIdentity` in
   * `@zhin.js/gateway/project`), never the path itself. The CLI refuses to talk to a gateway on this
   * machine whose id differs from the project it runs in (#1250). Absent on older gateways.
   */
  readonly project?: Readonly<{ id: string }>;
}

// ---- instance health (process, accounts, memory) ----

/**
 * `GET {base}/gateway/health` (`status.view`): the deployment's health as the gateway sees it,
 * answered by the gateway itself, so it also works while the instance is down. Meant for
 * monitoring and control planes that poll many deployments; `/pub/health` stays the bare liveness
 * probe and `/pub/ready` the runtime readiness probe. Answers 200 for `ok` / `degraded` and 503
 * for `down`, with the same body.
 *
 * The verdict follows `gateway.alerts`: an account counts as offline only once it has not been
 * online for `gateway.alerts.offlineAfter` (default 120 s), and memory only once the
 * `gateway.memoryAlert` alert is raised.
 */
export const GATEWAY_INSTANCE_HEALTH_PATH = '/gateway/health' as const;

/**
 * `ok`: the instance runs, every account is online (or stopped on purpose) and memory is below
 * `gateway.memoryAlert`. `degraded`: the instance runs but an account is offline past the grace,
 * a plugin failed and was left out, or the memory alert is raised. `down`: the instance does not run (crashed, restarting, starting,
 * stopped).
 */
export type GatewayInstanceHealthStatus = 'ok' | 'degraded' | 'down';

/** Why the verdict is not `ok`; one entry per cause. */
export interface GatewayInstanceHealthProblem {
  /**
   * `instance_not_running` (`state` says which), `endpoint_offline` (`endpoint` names the
   * account as `adapter/name`), `plugin_quarantined` (`plugin` failed to start and was left out),
   * `memory_high`.
   */
  readonly code: 'instance_not_running' | 'endpoint_offline' | 'plugin_quarantined' | 'memory_high';
  readonly state?: GatewayInstanceState;
  readonly endpoint?: string;
  readonly plugin?: string;
}

export interface GatewayInstanceHealthEndpoint {
  /** Stable account id within the instance. */
  readonly id: string;
  readonly adapter: string;
  readonly name: string;
  readonly online: boolean;
  /** Adapter phase: `online`, `starting`, `reconnecting`, `offline`, `failed`, `awaiting_assist`, … */
  readonly phase: string;
  /** Stopped on purpose (Console stop): never counted as offline. */
  readonly stopped?: boolean;
  /** Redacted reason of the last failed start. */
  readonly error?: string;
  /** ISO time the gateway first saw the account not online (absent while online or stopped). */
  readonly offlineSince?: string;
  /** Offline past `gateway.alerts.offlineAfter`: this account makes the verdict `degraded`. */
  readonly unhealthy: boolean;
}

export interface GatewayInstanceHealthReport {
  readonly status: GatewayInstanceHealthStatus;
  readonly checkedAt: string;
  readonly problems: readonly GatewayInstanceHealthProblem[];
  readonly gateway: Readonly<{ pid: number; uptimeMs: number; version?: string }>;
  readonly instance: Readonly<{
    state: GatewayInstanceState;
    ready: boolean;
    pid?: number;
    /** ISO time of the current process's `ready`. */
    startedAt?: string;
    uptimeMs?: number;
    generation?: number;
    /** Automatic restarts inside the supervisor's storm window. */
    recentRestarts: number;
    /** Last failure, without its log lines (read those with `zhin logs`). */
    lastFailure?: Readonly<{ reason: string; message: string; at: string; exitCode: number | null; signal: string | null }>;
  }>;
  /** Latest sample of the instance process; absent until it sent one (every 30 s) or while it does not run. */
  readonly memory?: Readonly<{
    rss: number;
    heapUsed: number;
    peakRss: number;
    /** `gateway.memoryAlert` in bytes. */
    thresholdBytes?: number;
    /** The memory alert is raised (RSS stayed above the threshold). */
    alert: boolean;
  }>;
  /**
   * Bot accounts as the instance last reported them; `null` while no running instance reported
   * any (stopped, starting, or an instance older than the report).
   */
  readonly endpoints: readonly GatewayInstanceHealthEndpoint[] | null;
  /** Grace before an account that is not online makes the verdict `degraded` (`gateway.alerts.offlineAfter`). */
  readonly offlineAfterMs: number;
}

export interface GatewayInstanceHealthReply {
  readonly success: boolean;
  readonly data: GatewayInstanceHealthReport;
}

// ---- gateway.instance.* ----

export type GatewayInstanceState = 'stopped' | 'starting' | 'running' | 'stopping' | 'backoff' | 'crashed';

export interface GatewayInstanceFailure {
  readonly reason: string;
  readonly message: string;
  readonly at: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly logTail: readonly string[];
}

/**
 * Memory trend of the instance process, from the samples it sends the gateway every 30 s (#1250).
 * Bytes; `at` is gateway time. `alert` is set while RSS stays above `gateway.memoryAlert`.
 */
export interface GatewayInstanceMemory {
  readonly latest: Readonly<{ rss: number; heapUsed: number; heapTotal: number; external: number; arrayBuffers: number; at: number }>;
  /** Highest RSS among this process's samples (a spike between two 30 s samples is not seen). */
  readonly peakRss: number;
  /** Latest RSS minus the oldest retained sample (up to one hour back). */
  readonly rssGrowth: number;
  readonly windowMs: number;
  /** Oldest first, up to 120 samples. */
  readonly samples: readonly Readonly<{ at: number; rss: number; heapUsed: number }>[];
  readonly alertThresholdBytes?: number;
  readonly alert?: Readonly<{ thresholdBytes: number; rss: number; since: number }>;
}

/** A plugin that failed to start and was left out of the running instance (ADR 0072). */
export interface GatewayQuarantinedPlugin {
  readonly instanceKey: string;
  readonly packageName: string;
  /** `resolve` / `config` / `load` / `setup` / `capability`. */
  readonly stage: string;
  readonly error: string;
  readonly at: number;
}

export interface GatewayInstanceStatus {
  readonly instanceId: 'default';
  readonly state: GatewayInstanceState;
  readonly pid?: number;
  readonly startedAt?: number;
  readonly generation?: number;
  readonly protocolVersion?: number;
  readonly lastExitCode: number | null;
  readonly lastExitSignal: string | null;
  readonly lastFailure?: GatewayInstanceFailure;
  readonly recentRestarts: number;
  /** Absent before the first sample and on older gateways or instances. */
  readonly memory?: GatewayInstanceMemory;
  /** Plugins the running instance is without because they failed; absent when none. */
  readonly quarantined?: readonly GatewayQuarantinedPlugin[];
  /**
   * The gateway process itself (`role: 'gateway'`), sampled when answering (#1250). The instance's
   * own sample is `GET {base}/system/status` → `process` (`role: 'instance'`). Absent on older gateways.
   */
  readonly gateway?: ConsoleProcessSample;
}

export interface GatewayInstanceLogsRequest {
  /** 1–1000, default 200. */
  readonly lines?: number;
}

export interface GatewayInstanceLogLine {
  readonly seq: number;
  readonly time: number;
  readonly stream: 'stdout' | 'stderr';
  readonly line: string;
}

export interface GatewayInstanceLogs {
  readonly lines: readonly GatewayInstanceLogLine[];
}

// ---- envelope ----

export interface GatewayRpcRequest {
  readonly type: string;
  readonly data?: unknown;
}

export type GatewayRpcErrorCode = 'invalid_input' | 'forbidden' | 'unmapped' | 'unknown_rpc' | 'conflict' | 'unavailable' | 'internal';

/**
 * One schema violation of a `gateway.plugins.declare` config. `path` is relative to the instance
 * section: `$` is the section itself, each further segment is `.` + an object key or array index
 * (`$.endpoints.0.id`); keys are not escaped. A `required` violation names the missing key.
 */
export interface GatewayValidationIssue {
  readonly path: string;
  readonly message: string;
}

/**
 * Structured details of an `invalid_input` error (today only `gateway.plugins.declare` schema
 * validation). Present only when non-empty; `message` still carries the same text joined.
 */
export interface GatewayRpcErrorDetails {
  readonly errors?: readonly GatewayValidationIssue[];
  /** Environment variables the config references (`${NAME}`) that are not set, sorted. */
  readonly missingEnv?: readonly string[];
}

export type GatewayRpcError = Readonly<{ code: GatewayRpcErrorCode; message: string; status: number }> & GatewayRpcErrorDetails;

export type GatewayRpcResponse<T = unknown> =
  | Readonly<{ ok: true; data: T }>
  | Readonly<{ ok: false; error: GatewayRpcError }>;

/**
 * Error reply of a `gateway.*` RPC on `POST {base}/console/request` (HTTP status = `status`).
 * `errors` / `missingEnv` are the {@link GatewayRpcErrorDetails}, present only when non-empty.
 */
export type GatewayRpcHttpErrorReply = Readonly<{
  success: false;
  code: GatewayRpcErrorCode;
  error: string;
  requestId?: unknown;
}> & GatewayRpcErrorDetails;

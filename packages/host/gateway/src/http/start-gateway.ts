/**
 * Gateway composition (ADR 0054 §1): the HTTP server and the instance supervisor, joined by a
 * pluggable instance transport (the bridge supplies the IPC one). CLI wiring lives elsewhere.
 */
import { isLoopbackHost, jsonResponse, resolveHttpConfig, type ResolvedHttpConfig, type TokenRegistry } from '@zhin.js/http';
import type { InstanceTransport } from '@zhin.js/http/bridge';
import { basename, join } from 'node:path';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { createConfigDocument } from '@zhin.js/runtime/config';
import { createEnvironmentLookup, expandEnvironmentValue } from '@zhin.js/kernel';
import { GATEWAY_INSTANCE_HEALTH_PATH, type GatewayInstanceHealthReply } from '@zhin.js/console';
import { findConfigFile } from '../project/config-file.js';
import { personalPrincipalKeyHints, personalPrincipalKeysOf } from '../iam/personal-principal-keys.js';
import { projectIdentity } from '../project/identity.js';
import { loadRuntimeEnvironmentLayers } from '../project/environment.js';
import { InstanceSupervisor, type InstanceSupervisorOptions } from '../supervisor/instance-supervisor.js';
import { GatewayAlertMonitor } from '../supervisor/alerts/monitor.js';
import { GatewayHealthView } from '../supervisor/health.js';
import { parseGatewayAlertSettings, type GatewayAlertSettings } from '../supervisor/alerts/settings.js';
import type { AlertFetch } from '../supervisor/alerts/channels.js';
import { GatewayPackageService } from '../packages/service.js';
import { GatewayVersionChecker } from '../packages/version-check.js';
import { gatewayVersion } from './gateway-version.js';
import { createGatewayRpcDispatcher, type GatewayRpcDispatcher, type GatewayRpcInstance } from '../packages/rpc.js';
import { createGatewayConsoleRpc } from './console-rpc.js';
import { createGatewayPluginSwitchRpc } from './plugin-switch-rpc.js';
import { startGatewayConsole, type GatewayConsole, type GatewayConsoleInstancePort, type GatewayConsoleOptions } from './gateway-console.js';
import { registerGatewayEventRoutes } from './gateway-events.js';
import { GatewayHttpServer } from './gateway-http-server.js';

const logger = getLogger('gateway');

/**
 * A transport the gateway owns; `dispose` runs on gateway close. The Console module also uses the
 * optional {@link GatewayConsoleInstancePort} methods (plugin catalog, instance audit,
 * `principal-revoked`) when the transport has them (`IpcInstanceTransport` does).
 */
export interface GatewayInstanceTransport extends InstanceTransport, Omit<GatewayConsoleInstancePort, 'ready' | 'onRoutes'> {
  dispose?(): void | Promise<void>;
  /** Told the bound listener addresses after listen (the instance's `HttpHost.address`). */
  setAddresses?(addresses: readonly import('@zhin.js/http').HttpHostAddress[]): void;
}

export interface InstanceTransportFactoryContext {
  readonly supervisor: InstanceSupervisor;
  readonly projectRoot: string;
}

export type InstanceTransportFactory = (context: InstanceTransportFactoryContext) => GatewayInstanceTransport;

export interface StartGatewayOptions {
  readonly projectRoot: string;
  /** Selects `.env.<environment>` for `http.*` placeholders. Default `development`. */
  readonly environment?: string;
  /** Overrides the `http` block of the project config. */
  readonly http?: ResolvedHttpConfig;
  /** Instance supervision; pass a supervisor to own its construction. */
  readonly supervisor: InstanceSupervisorOptions | InstanceSupervisor;
  readonly transport: InstanceTransportFactory;
  /** Console authentication registry (the Console module installs its access provider on it). */
  readonly tokenRegistry?: TokenRegistry;
  /**
   * Console access control in the gateway (project database, `/auth/*`, `iam.*`, setup,
   * onboarding, terminal, audit). Default on; `false` leaves only the bootstrap token (tests).
   */
  readonly console?: false | Omit<GatewayConsoleOptions, 'server' | 'projectRoot' | 'environment' | 'instance' | 'restartInstance'>;
  /** Longest wait for the project database before listening anyway (default 10 s). */
  readonly databaseWaitMs?: number;
  readonly retryAfterSeconds?: number;
  readonly maxRequestBodyBytes?: number;
  /** Start the instance after the server listens. Default true; a failed start keeps the gateway up. */
  readonly startInstance?: boolean;
  /**
   * Dependency transactions (`gateway.packages.*`). Default: a {@link GatewayPackageService} on
   * the project root over the supervisor; `false` disables the package RPC.
   */
  readonly packages?: GatewayPackageService | false;
  /**
   * A crashed instance is waiting for a source change (development), so a dependency transaction
   * starts it again like a running one. Default false.
   */
  readonly crashedWaitsForChange?: boolean;
  /**
   * `gateway.readyTimeout` for dependency transactions when the project sets none (see
   * {@link loadGatewaySettings}). Default 60 s.
   */
  readonly readyTimeoutMs?: number;
  /**
   * Reads the project's `gateway` block. Called before every instance start / restart (Console,
   * CLI, automatic restart after a crash) and every dependency transaction, so a changed
   * `gateway.readyTimeout` applies without restarting the gateway. Default
   * {@link loadGatewaySettings} on the project root; `false` reads nothing.
   */
  readonly settings?: false | (() => Promise<GatewaySettings>);
  /**
   * `gateway.alerts` crash / offline notifications. Default on (they still need a configured
   * channel); `false` turns the watch off (`--once`). `fetch` replaces the webhook client (tests).
   */
  readonly alerts?: false | { readonly fetch?: AlertFetch; readonly refreshIntervalMs?: number };
}

export interface RunningGateway {
  readonly http: GatewayHttpServer;
  readonly supervisor: InstanceSupervisor;
  readonly transport: GatewayInstanceTransport;
  readonly packages: GatewayPackageService | undefined;
  /** Console access control; undefined with `console: false`. */
  readonly console: GatewayConsole | undefined;
  /** The gateway RPC (`gateway.packages.*`, `gateway.instance.*`), shared with the local socket. */
  readonly rpc: GatewayRpcDispatcher;
  /** `gateway.alerts` watch; undefined with `alerts: false`. */
  readonly alerts: GatewayAlertMonitor | undefined;
  /** Deployment health (`GET {base}/gateway/health`). */
  readonly health: GatewayHealthView;
  /** Re-reads the `gateway` block (alerts included) now; `zhin alert test` calls it first. */
  refreshSettings(): Promise<void>;
  /**
   * True while the gateway owns the instance's lifecycle: a dependency transaction runs, or the
   * Console stopped the instance (a run must not end because of it).
   */
  ownsInstanceLifecycle(): boolean;
  /** Resolves when the first instance start attempt settled (never rejects). */
  readonly instanceStarted: Promise<void>;
  /** Stops the instance, then closes the listeners. */
  close(): Promise<void>;
}

/**
 * Reads and resolves the project's `http` config the same way the instance used to. Only the
 * `http` block is read: plugin declarations are not validated here, so a config the instance
 * rejects still leaves the Console reachable.
 */
export async function loadGatewayHttpConfig(projectRoot: string, environment = 'development'): Promise<ResolvedHttpConfig> {
  const file = findConfigFile(projectRoot);
  if (!file) return {};
  const [document, layers] = await Promise.all([
    createConfigDocument(join(projectRoot, file)).read().then((snapshot) => snapshot.document),
    loadRuntimeEnvironmentLayers(projectRoot, environment),
  ]);
  return resolveHttpConfig(document, layers.environments?.[environment], projectRoot);
}

/** The project's `gateway` block (ADR 0054 §4 / §5). */
export interface GatewaySettings {
  /** `gateway.readyTimeout` (seconds) in ms; undefined: the built-in 60 s. */
  readonly readyTimeoutMs?: number;
  /** `gateway.memoryAlert` (MB of instance RSS) in bytes; undefined: no memory alert. */
  readonly memoryAlertBytes?: number;
  /** `gateway.alerts`; undefined: no notifications. */
  readonly alerts?: GatewayAlertSettings;
}

const MEMORY_ALERT_MIN_MB = 64;
const MEMORY_ALERT_MAX_MB = 1_048_576;

/**
 * Reads the `gateway` block. An invalid value is logged and ignored (the instance rejects the
 * config on its own). A file that cannot be read or parsed (e.g. caught mid-write) throws, so the
 * caller keeps the values it has instead of treating every setting as removed; the gateway's
 * refresh catches it, so it never keeps the gateway down.
 */
/** Warnings last logged per project: a periodic re-read repeats them only when they change. */
const reportedSettingsWarnings = new Map<string, string>();

export async function loadGatewaySettings(projectRoot: string, environment = 'development'): Promise<GatewaySettings> {
  const file = findConfigFile(projectRoot);
  if (!file) return {};
  const block: unknown = (await createConfigDocument(join(projectRoot, file)).read()).document.gateway;
  if (block === undefined || block === null || typeof block !== 'object' || Array.isArray(block)) return {};
  const { readyTimeout, memoryAlert, alerts } = block as Record<string, unknown>;
  const settings: { readyTimeoutMs?: number; memoryAlertBytes?: number; alerts?: GatewayAlertSettings } = {};
  const warnings: { key: string; hint: string }[] = [];
  const warn = (key: string, hint: string): void => { warnings.push({ key, hint }); };
  if (readyTimeout !== undefined) {
    if (typeof readyTimeout === 'number' && Number.isInteger(readyTimeout) && readyTimeout >= 1 && readyTimeout <= 3600) {
      settings.readyTimeoutMs = readyTimeout * 1000;
    } else {
      warn('gateway.readyTimeout', 'integer seconds 1-3600; using 60');
    }
  }
  if (memoryAlert !== undefined) {
    if (typeof memoryAlert === 'number' && Number.isInteger(memoryAlert) && memoryAlert >= MEMORY_ALERT_MIN_MB && memoryAlert <= MEMORY_ALERT_MAX_MB) {
      settings.memoryAlertBytes = memoryAlert * 1024 * 1024;
    } else {
      warn('gateway.memoryAlert', `integer MB ${MEMORY_ALERT_MIN_MB}-${MEMORY_ALERT_MAX_MB}; alert off`);
    }
  }
  if (alerts !== undefined && alerts !== null) {
    // Webhook keys usually come from `.env` (`${ALERT_WEBHOOK}`), as `http.*` placeholders do.
    const layers = await loadRuntimeEnvironmentLayers(projectRoot, environment);
    const expanded = expandEnvironmentValue(alerts, createEnvironmentLookup(layers.environments?.[environment], process.env));
    const parsed = parseGatewayAlertSettings(expanded, warn);
    if (parsed) settings.alerts = parsed;
  }
  const reported = warnings.map(({ key, hint }) => `${key}\0${hint}`).join('\n');
  if (reported !== (reportedSettingsWarnings.get(projectRoot) ?? '')) {
    for (const { key, hint } of warnings) logger.warn(formatCompact({ op: 'gateway_config_invalid', key, hint }));
    reportedSettingsWarnings.set(projectRoot, reported);
  }
  return Object.freeze(settings);
}

export async function startGateway(options: StartGatewayOptions): Promise<RunningGateway> {
  const http = options.http ?? await loadGatewayHttpConfig(options.projectRoot, options.environment);
  const supervisor = options.supervisor instanceof InstanceSupervisor
    ? options.supervisor
    : new InstanceSupervisor(options.supervisor);
  const transport = options.transport({ supervisor, projectRoot: options.projectRoot });
  // `tokenRegistry` is read lazily: the server creates the default one.
  let registry: TokenRegistry | undefined = options.tokenRegistry;
  // gateway.readyTimeout is re-read before each start and transaction (ADR 0054 §4).
  const readSettings = options.settings === false ? undefined : options.settings ?? (() => loadGatewaySettings(options.projectRoot, options.environment));
  const alerts = options.alerts === false
    ? undefined
    : new GatewayAlertMonitor({
      supervisor,
      projectName: basename(options.projectRoot),
      ...(options.alerts?.fetch ? { fetch: options.alerts.fetch } : {}),
    });
  let configuredReadyTimeoutMs: number | undefined;
  // Refreshes can overlap (backoff, restart-request, start): only the latest read is applied.
  let refreshSeq = 0;
  const refreshSettings = async (): Promise<void> => {
    if (!readSettings) return;
    const seq = ++refreshSeq;
    let settings: GatewaySettings;
    try {
      settings = await readSettings();
    } catch (error) {
      // Keep the previous values, but say so: otherwise a broken config goes unnoticed.
      logger.warn(formatCompact({ op: 'gateway_settings_refresh_failed', error: error instanceof Error ? error.message : String(error), hint: 'keeping the previous gateway.* settings' }));
      return;
    }
    if (seq !== refreshSeq) return; // a newer refresh started meanwhile; it applies its own read
    configuredReadyTimeoutMs = settings.readyTimeoutMs;
    supervisor.setReadyTimeout(configuredReadyTimeoutMs);
    supervisor.setMemoryAlert(settings.memoryAlertBytes);
    alerts?.setSettings(settings.alerts);
  };
  // gateway.alerts edited while the instance keeps running (no restart) still take effect.
  const alertRefreshTimer = alerts && readSettings
    ? setInterval(() => {
      // Through refreshSettings: its sequence keeps a slow read from undoing a newer one.
      void refreshSettings();
    }, (options.alerts ? options.alerts.refreshIntervalMs : undefined) ?? 60_000)
    : undefined;
  alertRefreshTimer?.unref?.();
  // Automatic restarts wait in `backoff` (crash) or for the old process to stop (`restart-request`,
  // e.g. after a config change): refresh meanwhile.
  supervisor.on('state', (status: { readonly state: string }) => { if (status.state === 'backoff') void refreshSettings(); });
  supervisor.on('restart-request', () => { void refreshSettings(); });
  const packages = options.packages === false
    ? undefined
    : options.packages ?? new GatewayPackageService({
      projectRoot: options.projectRoot,
      instance: supervisor,
      readyTimeoutMs: () => configuredReadyTimeoutMs ?? options.readyTimeoutMs,
      beforeTransaction: refreshSettings,
      hasOwner: () => registry?.initialized() ?? true,
      ...(options.crashedWaitsForChange ? { restartCrashed: true } : {}),
    });
  let consoleStopped = false;
  const lifecycle: GatewayRpcInstance = {
    // Asking for a start ends the Console stop, whether or not the start succeeds.
    start: async () => { await refreshSettings(); consoleStopped = false; await supervisor.start(); },
    stop: async (stopOptions) => { consoleStopped = true; await supervisor.stop(stopOptions); },
    restart: async (restartOptions) => { await refreshSettings(); consoleStopped = false; await supervisor.restart(restartOptions); },
    status: () => supervisor.status(),
    logs: supervisor.logs,
  };
  // zhinjs/console#64: answered by the gateway itself, so it works while the instance is stopped.
  const version = packages
    ? new GatewayVersionChecker({
      projectRoot: options.projectRoot,
      inventory: async () => (await packages.inventory()).packages,
      gatewayVersion,
    })
    : undefined;
  const rpc = createGatewayRpcDispatcher({
    ...(packages ? { packages } : {}),
    ...(version ? { version } : {}),
    instance: lifecycle,
  });
  const server = new GatewayHttpServer({
    http,
    instance: { transport: () => transport, state: () => supervisor.state },
    ...(options.tokenRegistry ? { tokenRegistry: options.tokenRegistry } : {}),
    ...(options.retryAfterSeconds !== undefined ? { retryAfterSeconds: options.retryAfterSeconds } : {}),
    ...(options.maxRequestBodyBytes !== undefined ? { maxRequestBodyBytes: options.maxRequestBodyBytes } : {}),
    consoleRpc: createGatewayConsoleRpc(rpc),
    projectId: projectIdentity(options.projectRoot),
  });
  registry = server.tokenRegistry;
  // Deployment health for monitoring / control planes: same offline grace as gateway.alerts.
  const health = new GatewayHealthView({
    supervisor,
    ready: () => server.instanceReady,
    offlineAfterMs: () => alerts?.settings?.offlineAfterMs,
    gatewayVersion: gatewayVersion(),
  });
  const disposeHealthRoute = server.route('GET', `${server.apiBase}${GATEWAY_INSTANCE_HEALTH_PATH}`, () => {
    const report = health.report();
    const body: GatewayInstanceHealthReply = { success: report.status !== 'down', data: report };
    return jsonResponse(report.status === 'down' ? 503 : 200, body, { 'cache-control': 'no-store' });
  }, { summary: 'Deployment health: instance process, bot accounts, memory (ok / degraded / down)', tags: ['gateway'] });
  // The Console's global plugin switch is a gateway transaction (stop → write → start, rollback);
  // registered even without package management so it is never forwarded to the instance.
  const disposePluginSwitch = server.useConsoleRpc(createGatewayPluginSwitchRpc({ projectRoot: options.projectRoot, packages }));
  const disposeEvents = registerGatewayEventRoutes({
    server,
    ...(packages ? { packages } : {}),
    instance: { onChange: (listener) => transport.onRoutes(() => listener()) },
  });
  let gatewayConsole: GatewayConsole | undefined;
  try {
    // ADR 0054 §7: Console accounts live in the gateway's own connection to the project database.
    if (options.console !== false) {
      gatewayConsole = await startGatewayConsole({
        ...(options.console ?? {}),
        server,
        projectRoot: options.projectRoot,
        ...(options.environment ? { environment: options.environment } : {}),
        instance: transport,
        restartInstance: async () => {
          if (supervisor.state === 'stopped') return;
          await refreshSettings();
          await supervisor.restart({ reason: 'database' });
        },
      });
      await settleWithin(gatewayConsole.ready, options.databaseWaitMs ?? 10_000);
      // ADR 0059 §3: once the instance runs, a first-run SQLite project file exists; make sure the
      // store marker is there (normally written at connect time already).
      let markerChecked = false;
      supervisor.on('state', (status: { readonly state: string }) => {
        if (status.state === 'running') {
          const started = gatewayConsole;
          if (started) void reportPersonalPrincipalKeys(options.projectRoot, started);
        }
        if (markerChecked || status.state !== 'running') return;
        markerChecked = true;
        void gatewayConsole?.ensureStoreMarker();
      });
    }
    assertNotOpenOnNetwork(http, server.tokenRegistry);
    // Settings for the first instance start, read before listening so it starts right away.
    if (options.startInstance !== false) await refreshSettings();
    await server.listen().catch((error: unknown) => { throw describeListenError(error); });
  } catch (error) {
    clearInterval(alertRefreshTimer);
    alerts?.dispose();
    disposeHealthRoute();
    health.dispose();
    disposeEvents();
    disposePluginSwitch();
    await gatewayConsole?.close().catch(() => undefined);
    await transport.dispose?.();
    supervisor.dispose();
    throw error;
  }
  transport.setAddresses?.(server.addresses);
  const instanceStarted = options.startInstance === false
    ? Promise.resolve()
    : supervisor.start().catch((error: unknown) => {
      // The Console stays reachable to show the failure and the logs.
      logger.warn(formatCompact({
        op: 'gateway_instance_start_failed',
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  let closeResult: Promise<void> | undefined;
  return Object.freeze({
    http: server,
    supervisor,
    transport,
    packages,
    console: gatewayConsole,
    rpc,
    alerts,
    health,
    refreshSettings,
    ownsInstanceLifecycle: () => consoleStopped || packages?.activeTransaction !== undefined,
    instanceStarted,
    close(): Promise<void> {
      closeResult ??= (async () => {
        try {
          clearInterval(alertRefreshTimer);
          await supervisor.stop({ reason: 'gateway-stop' }).catch(() => undefined);
          alerts?.dispose();
          await transport.dispose?.();
        } finally {
          disposeHealthRoute();
          health.dispose();
          disposeEvents();
          disposePluginSwitch();
          await gatewayConsole?.close().catch(() => undefined);
          supervisor.dispose();
          await server.close();
        }
      })();
      return closeResult;
    },
  });
}

/**
 * `ai.personalPrincipals` keys that name no Console user: the instance cannot tell which id was
 * meant (it never reads gateway.db), so the gateway suggests the key (#1250). The suggestion names
 * Console users, so it goes to the **gateway's own** log (its stderr in the foreground,
 * `.zhin/logs/gateway.log` in the background), never into the instance log, which Console users
 * holding `status.view` can read. Best effort; never fails the start.
 */
async function reportPersonalPrincipalKeys(projectRoot: string, gatewayConsole: GatewayConsole): Promise<void> {
  try {
    const file = findConfigFile(projectRoot);
    if (!file) return;
    const keys = personalPrincipalKeysOf((await createConfigDocument(join(projectRoot, file)).read()).document);
    if (!keys.length) return;
    const iam = gatewayConsole.iam();
    if (!iam) return;
    for (const hint of personalPrincipalKeyHints(keys, await iam.listUsers())) logger.warn(hint);
  } catch {
    // The Console store may not be open yet; the next start reports it.
  }
}

/** Thrown when the gateway would serve an open Host on a network address. */
export class OpenHostOnNetworkError extends Error {
  readonly code = 'ZHIN_OPEN_HOST_ON_NETWORK';
  constructor(readonly host: string) {
    super(`http.host 为 ${host}（可从网络访问），但既没有初始化令牌（http.token），Console 也还没有所有者：`
      + '开放模式拥有全部权限，只允许监听本机地址。请运行 zhin doctor --fix 在 .env 生成 HTTP_TOKEN 并在配置里用 '
      + 'http.token: ${HTTP_TOKEN} 引用，或先运行 zhin console init 创建所有者；也可以把 http.host 改为 127.0.0.1。');
    this.name = 'OpenHostOnNetworkError';
  }
}

/**
 * An open Host (no bootstrap token, no owner yet) holds every permission and is only meant for
 * this machine. The per-request loopback check cannot see through a same-host reverse proxy that
 * adds no forwarding header, so a network-facing `http.host` must not start open (ADR 0049 §1).
 */
export function assertNotOpenOnNetwork(http: ResolvedHttpConfig, registry: TokenRegistry): void {
  if (registry.hasAnyToken() || isLoopbackHost(http.host)) return;
  throw new OpenHostOnNetworkError(http.host ?? '');
}

/** `listen EADDRINUSE …` in words, with what to do about it; any other error as it is. */
export function describeListenError(error: unknown): unknown {
  const { code, port, address } = (error ?? {}) as { code?: unknown; port?: unknown; address?: unknown };
  if (typeof port !== 'number' || (code !== 'EADDRINUSE' && code !== 'EACCES')) return error;
  const listener = `${typeof address === 'string' && address ? `${address}:` : ''}${port}`;
  const problem = code === 'EADDRINUSE'
    ? `端口 ${listener} 已被其他程序占用（可能是另一个 Zhin 项目）`
    : `没有权限监听端口 ${listener}`;
  return Object.assign(new Error(`${problem}：停掉占用它的程序，或在 zhin.config.yml 里把 http.port 改成别的端口`, { cause: error }), { code });
}

/** Waits for `promise` at most `ms` (the gateway listens anyway; the work continues). */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(() => undefined, () => undefined),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); timer.unref?.(); }),
  ]).finally(() => clearTimeout(timer));
}

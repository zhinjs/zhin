/**
 * Deployment health as the gateway sees it (`GET {base}/gateway/health`): the instance process,
 * the bot accounts it reports and its memory, folded into one `ok` / `degraded` / `down` verdict
 * that monitoring and control planes can poll. Answered by the gateway, so it still works while
 * the instance is down.
 *
 * The verdict uses the same rules as `gateway.alerts` ({@link GatewayAlertMonitor}): an account
 * is only unhealthy once it has not been online for `offlineAfter` (accounts stopped on purpose
 * never are), and memory only once the `gateway.memoryAlert` alert is raised. Unlike the alerts,
 * the instance counts as down as soon as it is not running, requested stops included: the bot does
 * not answer either way. And the grace of an offline account starts again when the instance
 * restarts (the monitor also re-arms its timers then, but remembers accounts it already reported).
 */
import type {
  GatewayInstanceHealthEndpoint,
  GatewayInstanceHealthProblem,
  GatewayInstanceHealthReport,
  GatewayInstanceState,
} from '@zhin.js/console';
import type { InstanceEndpointState } from '@zhin.js/http/bridge';
import type { InstanceStatus, InstanceSupervisor } from './instance-supervisor.js';
import { DEFAULT_ALERT_OFFLINE_AFTER_S } from './alerts/settings.js';

/** What the health view needs of the supervisor. */
export type HealthSupervisorPort = Pick<InstanceSupervisor, 'on' | 'off' | 'state' | 'status'>;

export interface GatewayHealthViewOptions {
  readonly supervisor: HealthSupervisorPort;
  /** Whether a ready instance serves requests (the HTTP server's view). Default: state `running`. */
  readonly ready?: () => boolean;
  /** `gateway.alerts.offlineAfter` in ms, read per report; default 120 s. */
  readonly offlineAfterMs?: () => number | undefined;
  readonly gatewayVersion?: string;
  readonly now?: () => number;
  /** Gateway process uptime in ms; default `process.uptime()`. */
  readonly gatewayUptimeMs?: () => number;
}

export const DEFAULT_HEALTH_OFFLINE_AFTER_MS = DEFAULT_ALERT_OFFLINE_AFTER_S * 1000;

interface TrackedEndpoint {
  readonly state: InstanceEndpointState;
  /** Gateway time the account was first seen not online (and not stopped). */
  readonly offlineSince?: number;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export class GatewayHealthView {
  readonly #supervisor: HealthSupervisorPort;
  readonly #ready: () => boolean;
  readonly #offlineAfterMs: () => number | undefined;
  readonly #version: string | undefined;
  readonly #now: () => number;
  readonly #gatewayUptimeMs: () => number;
  readonly #onState = (status: InstanceStatus): void => {
    if (status.state !== 'running') this.#endpoints = undefined;
  };
  readonly #onEndpoints = (endpoints: readonly InstanceEndpointState[]): void => this.#record(endpoints);
  /** Latest report of the running instance, by account id; undefined until one arrived. */
  #endpoints: Map<string, TrackedEndpoint> | undefined;
  #disposed = false;

  constructor(options: GatewayHealthViewOptions) {
    this.#supervisor = options.supervisor;
    this.#ready = options.ready ?? (() => this.#supervisor.state === 'running');
    this.#offlineAfterMs = options.offlineAfterMs ?? (() => undefined);
    this.#version = options.gatewayVersion;
    this.#now = options.now ?? Date.now;
    this.#gatewayUptimeMs = options.gatewayUptimeMs ?? (() => Math.round(process.uptime() * 1000));
    this.#supervisor.on('state', this.#onState);
    this.#supervisor.on('endpoints', this.#onEndpoints);
  }

  report(): GatewayInstanceHealthReport {
    const now = this.#now();
    const status = this.#supervisor.status();
    const running = status.state === 'running';
    const offlineAfterMs = this.#offlineAfterMs() ?? DEFAULT_HEALTH_OFFLINE_AFTER_MS;
    const problems: GatewayInstanceHealthProblem[] = [];
    if (!running) problems.push(Object.freeze({ code: 'instance_not_running', state: status.state as GatewayInstanceState }));

    let endpoints: GatewayInstanceHealthEndpoint[] | null = null;
    if (running && this.#endpoints) {
      endpoints = [];
      for (const { state, offlineSince } of this.#endpoints.values()) {
        const unhealthy = offlineSince !== undefined && now - offlineSince >= offlineAfterMs;
        if (unhealthy) problems.push(Object.freeze({ code: 'endpoint_offline', endpoint: `${state.adapter}/${state.name}` }));
        endpoints.push(Object.freeze({
          id: state.id,
          adapter: state.adapter,
          name: state.name,
          online: state.online,
          phase: state.phase,
          ...(state.stopped ? { stopped: true } : {}),
          ...(state.error ? { error: state.error } : {}),
          ...(offlineSince !== undefined ? { offlineSince: iso(offlineSince) } : {}),
          unhealthy,
        }));
      }
    }

    for (const plugin of running ? status.quarantined ?? [] : []) {
      problems.push(Object.freeze({ code: 'plugin_quarantined', plugin: plugin.instanceKey }));
    }

    const memoryStatus = running ? status.memory : undefined;
    if (memoryStatus?.alert) problems.push(Object.freeze({ code: 'memory_high' }));
    const memory = memoryStatus
      ? Object.freeze({
        rss: memoryStatus.latest.rss,
        heapUsed: memoryStatus.latest.heapUsed,
        peakRss: memoryStatus.peakRss,
        ...(memoryStatus.alertThresholdBytes !== undefined ? { thresholdBytes: memoryStatus.alertThresholdBytes } : {}),
        alert: memoryStatus.alert !== undefined,
      })
      : undefined;

    const failure = status.lastFailure;
    const instance = Object.freeze({
      state: status.state as GatewayInstanceState,
      ready: running && this.#ready(),
      ...(status.pid !== undefined ? { pid: status.pid } : {}),
      ...(status.startedAt !== undefined ? { startedAt: iso(status.startedAt), uptimeMs: Math.max(0, now - status.startedAt) } : {}),
      ...(status.generation !== undefined ? { generation: status.generation } : {}),
      recentRestarts: status.recentRestarts,
      ...(failure ? {
        lastFailure: Object.freeze({
          reason: failure.reason,
          message: failure.message,
          at: iso(failure.at),
          exitCode: failure.exitCode,
          signal: failure.signal,
        }),
      } : {}),
    });

    return Object.freeze({
      status: !running ? 'down' : problems.length > 0 ? 'degraded' : 'ok',
      checkedAt: iso(now),
      problems: Object.freeze(problems),
      gateway: Object.freeze({
        pid: process.pid,
        uptimeMs: this.#gatewayUptimeMs(),
        ...(this.#version ? { version: this.#version } : {}),
      }),
      instance,
      ...(memory ? { memory } : {}),
      endpoints: endpoints ? Object.freeze(endpoints) : null,
      offlineAfterMs,
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#supervisor.off('state', this.#onState);
    this.#supervisor.off('endpoints', this.#onEndpoints);
  }

  #record(endpoints: readonly InstanceEndpointState[]): void {
    if (this.#supervisor.state !== 'running') return;
    const previous = this.#endpoints;
    const next = new Map<string, TrackedEndpoint>();
    const now = this.#now();
    for (const state of endpoints) {
      const offline = !state.online && !state.stopped;
      const since = offline ? previous?.get(state.id)?.offlineSince ?? now : undefined;
      next.set(state.id, since === undefined ? { state } : { state, offlineSince: since });
    }
    this.#endpoints = next;
  }
}

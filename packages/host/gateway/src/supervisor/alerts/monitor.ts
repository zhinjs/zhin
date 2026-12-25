/**
 * `gateway.alerts` watch: turns supervisor events into notifications for the person who runs the
 * deployment, so an outage is not first noticed by the bot's users.
 *
 * - Instance: a crash that the gateway restarts on its own is reported once it is back
 *   (`instance.crash`, folded within the cooldown); a crash storm that leaves the instance
 *   `crashed` (`instance.crashed`) or a restart that is not back after `downAfter`
 *   (`instance.down`) is reported at once, and its recovery when the instance runs again.
 * - Accounts: an account the instance reports as not online for `offlineAfter` (dropped, kicked,
 *   login expired, waiting for a QR scan) is reported once per cooldown, and again when it is back.
 *   Accounts are only watched while the instance runs; instance alerts cover the rest.
 * - Plugins: a plugin the instance started without because it failed (`plugin.quarantined`, ADR 0072).
 * - Memory: `gateway.memoryAlert` raising and clearing.
 *
 * Requested stops (Console, `zhin stop`, dependency transactions) are never reported.
 */
import { hostname } from 'node:os';
import { formatCompact, getLogger } from '@zhin.js/logger';
import type { InstanceEndpointState, InstanceQuarantinedPlugin } from '@zhin.js/http/bridge';
import type { InstanceMemoryAlert } from '../memory-trend.js';
import type { InstanceFailure, InstanceStatus, InstanceSupervisor } from '../instance-supervisor.js';
import { deliverAlert, type AlertFetch, type GatewayAlert, type GatewayAlertDelivery, type GatewayAlertKind, type GatewayAlertLevel } from './channels.js';
import type { GatewayAlertEvent, GatewayAlertSettings } from './settings.js';

/** What the monitor needs of the supervisor. */
export type AlertSupervisorPort = Pick<InstanceSupervisor, 'on' | 'off' | 'state' | 'sendAlert'>;

export interface GatewayAlertMonitorOptions {
  readonly supervisor: AlertSupervisorPort;
  /** Default label (`gateway.alerts.name` wins). */
  readonly projectName: string;
  readonly settings?: GatewayAlertSettings;
  readonly host?: string;
  readonly fetch?: AlertFetch;
  readonly now?: () => number;
}

interface PendingEndpoint {
  state: InstanceEndpointState;
  readonly timer: ReturnType<typeof setTimeout>;
}

const MAX_LOG_LINE_LENGTH = 300;
const MEGABYTE = 1024 * 1024;

function minutes(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`;
  const value = ms / 60_000;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} 分钟`;
}

const PHASE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  pending: '未启动',
  starting: '启动中',
  reconnecting: '重连中',
  offline: '离线',
  failed: '启动失败',
  retrying: '启动失败，等待重试',
  awaiting_assist: '等待人工登录（扫码 / 验证）',
});

function failureLine(failure: InstanceFailure): string {
  const reason: Record<InstanceFailure['reason'], string> = {
    'exit': '进程异常退出',
    'spawn-error': '进程无法启动',
    'ready-timeout': '启动超时',
    'protocol-mismatch': '网关与实例版本不匹配',
    'restart-storm': '短时间内重启过多',
  };
  return `原因：${reason[failure.reason]}（${failure.message}）`;
}

const QUARANTINE_SETTLE_MS = 10_000;

export class GatewayAlertMonitor {
  readonly #supervisor: AlertSupervisorPort;
  readonly #projectName: string;
  readonly #host: string;
  readonly #fetch: AlertFetch | undefined;
  readonly #now: () => number;
  readonly #logger = getLogger('gateway');
  readonly #listeners: [string, (...args: unknown[]) => void][] = [];
  #settings: GatewayAlertSettings | undefined;
  #disposed = false;

  // instance
  #failures = 0;
  #foldedFailures = 0;
  #lastFailure: InstanceFailure | undefined;
  #downTimer: ReturnType<typeof setTimeout> | undefined;
  /** `instance.down` / `instance.crashed` were raised for the current outage (sent or not). */
  #downSent = false;
  #crashedSent = false;
  /** A down / crashed alert was delivered: the next `running` is reported as recovery. */
  #recoveryPending = false;
  /** Latest account report of the running instance, re-evaluated when alerts are turned on. */
  #lastEndpoints: readonly InstanceEndpointState[] | undefined;
  // accounts
  readonly #pending = new Map<string, PendingEndpoint>();
  /** Accounts reported offline (kept across instance restarts until they are back or gone). */
  readonly #alerted = new Map<string, InstanceEndpointState>();
  // plugins
  #quarantineTimer: ReturnType<typeof setTimeout> | undefined;
  // memory
  #memoryAlerted = false;
  /** Last time each subject was alerted, for the cooldown. */
  readonly #lastSent = new Map<string, number>();

  constructor(options: GatewayAlertMonitorOptions) {
    this.#supervisor = options.supervisor;
    this.#projectName = options.projectName;
    this.#host = options.host ?? hostname();
    this.#fetch = options.fetch;
    this.#now = options.now ?? Date.now;
    this.#settings = options.settings;
    this.#listen('state', (status: InstanceStatus) => this.#onState(status));
    this.#listen('failure', (failure: InstanceFailure) => this.#onFailure(failure));
    this.#listen('endpoints', (endpoints: readonly InstanceEndpointState[]) => this.#onEndpoints(endpoints));
    this.#listen('quarantine', (plugins: readonly InstanceQuarantinedPlugin[]) => this.#onQuarantine(plugins));
    this.#listen('memory-alert', (alert: InstanceMemoryAlert) => this.#onMemoryAlert(alert));
    this.#listen('memory-alert-cleared', (cleared: Readonly<{ alert: InstanceMemoryAlert; rss: number }>) => this.#onMemoryCleared(cleared));
  }

  /** Current `gateway.alerts` (re-read by the gateway before starts and restarts); undefined: off. */
  get settings(): GatewayAlertSettings | undefined { return this.#settings; }

  setSettings(settings: GatewayAlertSettings | undefined): void {
    const enabled = !this.#settings && settings;
    this.#settings = settings;
    if (!settings) this.#clearPending();
    // Accounts already offline when alerts are turned on are watched from now on.
    else if (enabled && this.#lastEndpoints) this.#onEndpoints(this.#lastEndpoints);
  }

  /** Sends a test notification to every channel (`zhin alert test`); resolves with each result. */
  async test(): Promise<readonly GatewayAlertDelivery[]> {
    const settings = this.#settings;
    if (!settings) return [];
    const lines = [`这是一条测试通知：收到它说明告警渠道可用。`, `实例状态：${this.#supervisor.state}`];
    return this.#deliver(settings, this.#alert('test', 'test', 'info', '告警渠道测试', lines, {}));
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const off = this.#supervisor.off.bind(this.#supervisor) as (event: string, listener: (...args: unknown[]) => void) => unknown;
    for (const [event, listener] of this.#listeners) off(event, listener);
    clearTimeout(this.#downTimer);
    clearTimeout(this.#quarantineTimer);
    this.#clearPending();
  }

  #listen<A extends unknown[]>(event: string, listener: (...args: A) => void): void {
    const wrapped = listener as unknown as (...args: unknown[]) => void;
    this.#listeners.push([event, wrapped]);
    const on = this.#supervisor.on.bind(this.#supervisor) as (event: string, listener: (...args: unknown[]) => void) => unknown;
    on(event, wrapped);
  }

  // ---- instance

  #onFailure(failure: InstanceFailure): void {
    this.#lastFailure = failure;
    // A storm ends with a second `failure` (`restart-storm`) for the exit already counted.
    if (failure.reason !== 'restart-storm') this.#failures += 1;
    const settings = this.#settings;
    if (!settings || this.#downTimer || this.#downSent || this.#crashedSent) return;
    this.#downTimer = setTimeout(() => {
      this.#downTimer = undefined;
      const current = this.#settings;
      if (!current || this.#supervisor.state === 'running' || this.#downSent || this.#crashedSent) return;
      this.#downSent = true;
      if (this.#send(current, 'crash', 'instance.down', 'critical', `实例异常退出，${minutes(current.downAfterMs)}内没能恢复`, [
        ...(this.#lastFailure ? [failureLine(this.#lastFailure)] : []),
        `期间退出 ${this.#failures} 次，网关仍在尝试重启；请检查日志（zhin logs）。`,
        ...this.#logTail(current),
      ], { failures: this.#failures, state: this.#supervisor.state })) this.#recoveryPending = true;
    }, settings.downAfterMs);
    this.#downTimer.unref?.();
  }

  #onState(status: InstanceStatus): void {
    if (status.state !== 'running') {
      clearTimeout(this.#quarantineTimer);
      this.#clearPending();
      this.#lastEndpoints = undefined;
      // Any memory alert ended with the process: reported by the crash, not as "memory dropped".
      this.#memoryAlerted = false;
    }
    const settings = this.#settings;
    if (status.state === 'running') {
      clearTimeout(this.#downTimer);
      this.#downTimer = undefined;
      const outage = this.#downSent || this.#crashedSent;
      this.#downSent = false;
      this.#crashedSent = false;
      if (this.#recoveryPending) {
        this.#recoveryPending = false;
        this.#failures = 0;
        if (settings) this.#send(settings, 'recovery', 'instance.recovered', 'info', '实例已恢复运行', [`进程 PID：${status.pid ?? '未知'}`], { state: 'running' });
      } else if (outage) {
        this.#failures = 0;
      } else if (this.#failures > 0) {
        const failures = this.#failures + this.#foldedFailures;
        this.#failures = 0;
        if (!settings) return;
        if (this.#coolingDown(settings, 'instance.crash')) {
          this.#foldedFailures = failures;
          return;
        }
        this.#foldedFailures = 0;
        this.#send(settings, 'crash', 'instance.crash', 'warning', `实例异常退出，已自动重启恢复`, [
          ...(this.#lastFailure ? [failureLine(this.#lastFailure)] : []),
          `累计退出 ${failures} 次（含冷却期内合并的）。`,
          ...this.#logTail(settings),
        ], { failures });
      }
      return;
    }
    if (status.state === 'crashed') {
      clearTimeout(this.#downTimer);
      this.#downTimer = undefined;
      // Reported once per outage; after `instance.down` it still says the restarts stopped.
      if (this.#crashedSent) return;
      this.#crashedSent = true;
      const failures = this.#failures;
      if (!settings) return;
      if (this.#send(settings, 'crash', 'instance.crashed', 'critical', '实例多次崩溃，网关已停止自动重启', [
        ...(this.#lastFailure ? [failureLine(this.#lastFailure)] : []),
        '机器人已离线，需要人工处理：查看 zhin logs，修复后在 Console 或用 zhin restart 重新启动。',
        ...this.#logTail(settings),
      ], { failures, state: 'crashed' })) this.#recoveryPending = true;
      return;
    }
    if (status.state === 'stopped') {
      // A requested stop (Console, CLI, transaction, or the stop half of `zhin restart`): nothing to
      // report. A reported outage keeps its recovery pending until the instance runs again.
      clearTimeout(this.#downTimer);
      this.#downTimer = undefined;
      this.#failures = 0;
      this.#foldedFailures = 0;
      this.#downSent = false;
      this.#crashedSent = false;
    }
  }

  #logTail(settings: GatewayAlertSettings): string[] {
    const tail = this.#lastFailure?.logTail ?? [];
    if (settings.logLines === 0 || tail.length === 0) return [];
    return ['最后几行日志：', ...tail.slice(-settings.logLines).map((line) => line.length > MAX_LOG_LINE_LENGTH ? `${line.slice(0, MAX_LOG_LINE_LENGTH)}…` : line)];
  }

  // ---- accounts

  #onEndpoints(endpoints: readonly InstanceEndpointState[]): void {
    if (this.#supervisor.state !== 'running') return;
    this.#lastEndpoints = endpoints;
    const settings = this.#settings;
    if (!settings) return;
    const present = new Set<string>();
    for (const endpoint of endpoints) {
      present.add(endpoint.id);
      const pending = this.#pending.get(endpoint.id);
      if (endpoint.online || endpoint.stopped) {
        if (pending) {
          clearTimeout(pending.timer);
          this.#pending.delete(endpoint.id);
        }
        const alerted = this.#alerted.get(endpoint.id);
        if (alerted && endpoint.online) {
          this.#alerted.delete(endpoint.id);
          this.#send(settings, 'recovery', 'endpoint.recovered', 'info', `账号 ${this.#accountLabel(endpoint)} 已重新上线`, [], {
            adapter: endpoint.adapter, endpoint: endpoint.name,
          });
        } else if (alerted) {
          // Stopped on purpose after the alert: no recovery to report.
          this.#alerted.delete(endpoint.id);
        }
        continue;
      }
      if (this.#alerted.has(endpoint.id)) {
        this.#alerted.set(endpoint.id, endpoint);
        continue;
      }
      if (pending) {
        pending.state = endpoint;
        continue;
      }
      const timer = setTimeout(() => this.#endpointTimeout(endpoint.id), settings.offlineAfterMs);
      timer.unref?.();
      this.#pending.set(endpoint.id, { state: endpoint, timer });
    }
    for (const [id, pending] of [...this.#pending]) {
      if (present.has(id)) continue;
      clearTimeout(pending.timer);
      this.#pending.delete(id);
    }
    for (const id of [...this.#alerted.keys()]) if (!present.has(id)) this.#alerted.delete(id);
  }

  #endpointTimeout(id: string): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    const settings = this.#settings;
    if (!settings || this.#supervisor.state !== 'running') return;
    const endpoint = pending.state;
    const subject = `endpoint.offline:${id}`;
    const wait = this.#cooldownLeft(settings, subject);
    if (wait > 0) {
      // Still offline but alerted recently: check again when the cooldown ends (the instance only
      // reports changes, so nothing else would re-arm it).
      const timer = setTimeout(() => this.#endpointTimeout(id), wait);
      timer.unref?.();
      this.#pending.set(id, { state: endpoint, timer });
      return;
    }
    const phase = PHASE_LABEL[endpoint.phase] ?? endpoint.phase;
    const sent = this.#send(settings, 'offline', 'endpoint.offline', 'warning', `账号 ${this.#accountLabel(endpoint)} 已离线超过 ${minutes(settings.offlineAfterMs)}`, [
      `状态：${phase}`,
      ...(endpoint.error ? [`原因：${endpoint.error}`] : []),
      ...(endpoint.phase === 'awaiting_assist' ? ['需要在 Console 的账号页完成扫码或验证。'] : []),
    ], { adapter: endpoint.adapter, endpoint: endpoint.name, phase: endpoint.phase }, subject);
    if (sent) this.#alerted.set(id, endpoint);
  }

  #accountLabel(endpoint: InstanceEndpointState): string {
    return `${endpoint.adapter}/${endpoint.name}`;
  }

  #clearPending(): void {
    for (const pending of this.#pending.values()) clearTimeout(pending.timer);
    this.#pending.clear();
  }

  // ---- plugins

  /** Waits a moment: a package operation that broke the plugin stops this instance again to roll back. */
  #onQuarantine(plugins: readonly InstanceQuarantinedPlugin[]): void {
    clearTimeout(this.#quarantineTimer);
    if (plugins.length === 0) return;
    this.#quarantineTimer = setTimeout(() => this.#reportQuarantined(plugins), QUARANTINE_SETTLE_MS);
    this.#quarantineTimer.unref?.();
  }

  #reportQuarantined(plugins: readonly InstanceQuarantinedPlugin[]): void {
    const settings = this.#settings;
    if (!settings) return;
    // Each start with the same broken plugin reports it again: the cooldown is per plugin.
    const fresh = plugins.filter((plugin) => !this.#coolingDown(settings, `plugin.quarantined:${plugin.instanceKey}`));
    for (const plugin of fresh) {
      this.#send(settings, 'crash', 'plugin.quarantined', 'warning', `插件 ${plugin.instanceKey} 启动失败，机器人已在没有它的情况下运行`, [
        `原因：${plugin.error}`,
        `修好后重启实例（zhin restart）；不再需要就停用它：zhin disable ${plugin.instanceKey}`,
      ], { plugin: plugin.instanceKey, package: plugin.packageName, stage: plugin.stage }, `plugin.quarantined:${plugin.instanceKey}`);
    }
  }

  // ---- memory

  #onMemoryAlert(alert: InstanceMemoryAlert): void {
    const settings = this.#settings;
    if (!settings || this.#coolingDown(settings, 'memory.high')) return;
    this.#memoryAlerted = this.#send(settings, 'memory', 'memory.high', 'warning', '实例内存持续超过告警阈值', [
      `当前 ${Math.round(alert.rss / MEGABYTE)} MB，阈值 ${Math.round(alert.thresholdBytes / MEGABYTE)} MB（gateway.memoryAlert）。`,
    ], { rssMB: Math.round(alert.rss / MEGABYTE), thresholdMB: Math.round(alert.thresholdBytes / MEGABYTE) });
  }

  #onMemoryCleared(cleared: Readonly<{ alert: InstanceMemoryAlert; rss: number }>): void {
    if (!this.#memoryAlerted) return;
    this.#memoryAlerted = false;
    // Cleared by an exit / restart (the crash says so) or by raising / removing the threshold: RSS
    // did not drop, so there is nothing to report.
    if (this.#supervisor.state !== 'running' || cleared.rss >= cleared.alert.thresholdBytes) return;
    const settings = this.#settings;
    if (!settings) return;
    this.#send(settings, 'recovery', 'memory.recovered', 'info', '实例内存已回落', [
      `当前 ${Math.round(cleared.rss / MEGABYTE)} MB，阈值 ${Math.round(cleared.alert.thresholdBytes / MEGABYTE)} MB。`,
    ], { rssMB: Math.round(cleared.rss / MEGABYTE) });
  }

  // ---- delivery

  #coolingDown(settings: GatewayAlertSettings, subject: string): boolean {
    return this.#cooldownLeft(settings, subject) > 0;
  }

  /** Milliseconds until `subject` may be alerted again (0: now). */
  #cooldownLeft(settings: GatewayAlertSettings, subject: string): number {
    const last = this.#lastSent.get(subject);
    return last === undefined ? 0 : Math.max(0, last + settings.cooldownMs - this.#now());
  }

  #alert(
    kind: GatewayAlertKind,
    event: GatewayAlertEvent | 'test',
    level: GatewayAlertLevel,
    title: string,
    lines: readonly string[],
    details: Readonly<Record<string, string | number | boolean>>,
  ): GatewayAlert {
    return Object.freeze({
      kind, event, level, title,
      project: this.#settings?.name ?? this.#projectName,
      host: this.#host,
      lines: Object.freeze([...lines]),
      at: this.#now(),
      details: Object.freeze({ ...details }),
    });
  }

  /**
   * Queues one alert when its event is subscribed; returns whether it was queued. `subject` keys
   * the cooldown (default: the kind).
   */
  #send(
    settings: GatewayAlertSettings,
    event: GatewayAlertEvent,
    kind: GatewayAlertKind,
    level: GatewayAlertLevel,
    title: string,
    lines: readonly string[],
    details: Readonly<Record<string, string | number | boolean>>,
    subject: string = kind,
  ): boolean {
    if (this.#disposed || !settings.events.has(event)) return false;
    this.#lastSent.set(subject, this.#now());
    void this.#deliver(settings, this.#alert(kind, event, level, title, lines, details));
    return true;
  }

  async #deliver(settings: GatewayAlertSettings, alert: GatewayAlert): Promise<readonly GatewayAlertDelivery[]> {
    const results = await deliverAlert(settings.channels, alert, {
      ...(this.#fetch ? { fetch: this.#fetch } : {}),
      sendThroughInstance: (request) => this.#supervisor.sendAlert(request),
    });
    for (const result of results) {
      if (result.ok) continue;
      this.#logger.warn(formatCompact({ op: 'gateway_alert_failed', kind: alert.kind, channel: result.channel, error: result.error }));
    }
    const sent = results.filter((result) => result.ok).length;
    this.#logger.info(formatCompact({ op: 'gateway_alert', kind: alert.kind, level: alert.level, sent, channels: results.length }));
    return results;
  }
}

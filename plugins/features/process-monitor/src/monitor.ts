import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import v8 from 'node:v8';
import { definePluginStore, formatDateTime, getLogger } from 'zhin.js';

const logger = getLogger('process-monitor');

export interface NotifyChannel {
  type: 'webhook';
  target: string;
}

export interface ProcessMonitorConfig {
  enabled?: boolean;
  notifyChannels?: NotifyChannel[];
  notifyOnStart?: boolean;
  notifyOnRestart?: boolean;
  notifyOnCrash?: boolean;
}

export interface ProcessStartupEvent {
  readonly reason: 'restart' | 'crash';
  /** Epoch milliseconds of the startup that detected the event. */
  readonly at: number;
}

export interface ProcessState {
  lastPid?: number;
  lastStartTime?: number;
  lastAliveTime?: number;
  cleanExit?: boolean;
  /** Cumulative counters since {@link trackingSince}; they survive restarts in `process-state.json`. */
  restartCount: number;
  crashCount: number;
  totalUptime: number;
  /**
   * When the cumulative counters started (epoch ms). Files written before this field existed get
   * the file's creation time (or modification time) and `trackingSinceEstimated: true`.
   */
  trackingSince?: number;
  trackingSinceEstimated?: boolean;
  /** Timestamped restarts / crashes, newest last, bounded by {@link EVENT_RETENTION_MS} and {@link MAX_EVENTS}. */
  events?: ProcessStartupEvent[];
  /** When `events` recording started; windows that reach further back are incomplete. */
  eventsSince?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Keep a month of startup events: enough for the 24 h window and short trends. */
export const EVENT_RETENTION_MS = 30 * DAY_MS;
export const MAX_EVENTS = 500;

/** Upper bound for one Webhook request, so a dead receiver cannot hold up the others. */
const NOTIFY_TIMEOUT_MS = 10_000;
/** How often the running process records that it is alive; bounds the error of a crash's uptime. */
export const HEARTBEAT_MS = 60_000;
/** The one process-wide `exit` listener; it outlives plugin reloads and always belongs to the latest monitor. */
const exitHookKey = Symbol.for('zhin.process-monitor.exit-hook');

export type StartupReason = 'start' | 'restart' | 'crash';
export type ResolvedProcessMonitorConfig = ReturnType<typeof resolveProcessMonitorConfig>;

export const processMonitorStore = definePluginStore<ProcessMonitor>(
  'zhin.process-monitor.runtime',
  'Owner-scoped process monitor state and lifecycle',
);
export const processMonitorToken = processMonitorStore;

export function resolveProcessMonitorConfig(raw: ProcessMonitorConfig | undefined) {
  return {
    enabled: raw?.enabled ?? true,
    notifyChannels: raw?.notifyChannels ?? [],
    notifyOnStart: raw?.notifyOnStart ?? true,
    notifyOnRestart: raw?.notifyOnRestart ?? true,
    notifyOnCrash: raw?.notifyOnCrash ?? true,
  };
}

export function formatUptime(ms: number, locale?: Locale): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return t(locale)('days', { days, hours: hours % 24 });
  if (hours > 0) return t(locale)('hours', { hours, minutes: minutes % 60 });
  if (minutes > 0) return t(locale)('minutes', { minutes });
  return t(locale)('seconds', { seconds });
}

export function classifyStartup(
  state: ProcessState,
  currentPid: number,
  now = Date.now(),
): { reason: StartupReason; uptime?: number } {
  if (!state.lastPid || !state.lastStartTime) return { reason: 'start' };
  if (state.lastPid === currentPid) return { reason: 'start' };
  const endTime = state.lastAliveTime != null && state.lastAliveTime >= state.lastStartTime
    ? state.lastAliveTime
    : now;
  const uptime = Math.max(0, endTime - state.lastStartTime);
  // With a heartbeat the missing clean exit is proof of a crash however long the run was. Only
  // files written before the heartbeat existed still need the "quick relaunch" guess.
  return state.cleanExit === true || (state.lastAliveTime == null && uptime >= 5 * 60 * 1000)
    ? { reason: 'restart', uptime }
    : { reason: 'crash', uptime };
}

export interface ProcessMonitorOptions {
  readonly stateFile?: string;
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
}

export type ProcessMonitorStatusSnapshot = {
  readonly pid: number;
  /** This run (since the current process started), formatted in the requested locale. */
  readonly uptime: string;
  readonly uptimeMs: number;
  /** Both Console locales, so the page never mixes a Chinese duration into an English view. */
  readonly uptimeI18n: Readonly<{ readonly 'zh-CN': string; readonly en: string; readonly [locale: string]: string }>;
  /** This run's start (ISO) and why the monitor thinks it started. */
  readonly startedAt: string;
  readonly startReason: StartupReason | 'unknown';
  readonly rssMb: number;
  readonly heapUsedMb: number;
  readonly heapTotalMb: number;
  /** Cumulative since {@link trackingSince}. */
  readonly restartCount: number;
  readonly crashCount: number;
  readonly totalUptime: string;
  readonly totalUptimeMs: number;
  readonly totalUptimeI18n: Readonly<{ readonly 'zh-CN': string; readonly en: string; readonly [locale: string]: string }>;
  /** `YYYY-MM-DD` the cumulative counters start from; empty when unknown. */
  readonly trackingSince: string;
  readonly trackingSinceEstimated: boolean;
  /** Crashes / restarts detected in the last 24 hours. */
  readonly crashesLast24h: number;
  readonly restartsLast24h: number;
  /** False while timestamped events cover less than the full 24 hours (recently upgraded state file). */
  readonly last24hComplete: boolean;
  readonly hostname: string;
  readonly platform: string;
  readonly nodeVersion: string;
  readonly healthy: boolean;
};

export type ProcessMonitorEventEntry = {
  readonly reason: 'restart' | 'crash';
  readonly at: number;
  readonly iso: string;
};

export type ProcessMonitorNotifyChannelStatus = {
  readonly index: number;
  readonly type: NotifyChannel['type'];
  readonly target: string;
  readonly configured: boolean;
};

export type ProcessMonitorNotifyChannelAttempt = {
  readonly index: number;
  readonly type: NotifyChannel['type'];
  readonly target: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly error?: string;
};

export type ProcessMonitorNotifyTestResult = {
  readonly testedAt: string;
  readonly ok: boolean;
  readonly sentCount: number;
  readonly failedCount: number;
  readonly message: string;
  readonly results: readonly ProcessMonitorNotifyChannelAttempt[];
};

export type ProcessMonitorAlertPolicy = {
  readonly heapWarnPercent: number;
  readonly rssWarnMb: number;
  readonly eventLoopWarnMs: number;
};

export type ProcessMonitorHeapSpace = {
  readonly name: string;
  readonly usedMb: number;
  readonly sizeMb: number;
  readonly availableMb: number;
};

export type ProcessMonitorHeapStats = {
  readonly heapSizeLimitMb: number;
  readonly totalPhysicalSizeMb: number;
  readonly totalAvailableSizeMb: number;
  readonly mallocedMemoryMb: number;
  readonly peakMallocedMemoryMb: number;
  readonly nativeContexts: number;
  readonly detachedContexts: number;
};

export type ProcessMonitorResourceUsage = {
  readonly maxRssMb: number;
  readonly voluntaryContextSwitches: number;
  readonly involuntaryContextSwitches: number;
  readonly fsRead: number;
  readonly fsWrite: number;
};

export type ProcessMonitorPolicyPatch = {
  readonly enabled?: boolean;
  readonly notifyOnStart?: boolean;
  readonly notifyOnRestart?: boolean;
  readonly notifyOnCrash?: boolean;
  readonly heapWarnPercent?: number;
  readonly rssWarnMb?: number;
  readonly eventLoopWarnMs?: number;
};

export type ProcessMonitorConsoleSnapshot = ProcessMonitorStatusSnapshot & {
  readonly externalMb: number;
  readonly arrayBuffersMb: number;
  readonly cpuUserMs: number;
  readonly cpuSystemMs: number;
  readonly cpuUsagePct?: number;
  readonly cpuCores?: number;
  readonly cpuLoadAvg: readonly [number, number, number];
  readonly systemTotalMemMb: number;
  readonly systemFreeMemMb: number;
  readonly eventLoopUtilization?: number;
  readonly eventLoopDelayMs?: number;
  readonly heapStats?: ProcessMonitorHeapStats;
  readonly heapSpaces?: readonly ProcessMonitorHeapSpace[];
  readonly resourceUsage?: ProcessMonitorResourceUsage;
  readonly alertPolicy?: ProcessMonitorAlertPolicy;
  readonly events: readonly ProcessMonitorEventEntry[];
  readonly eventsTotal: number;
  readonly eventsSince: string;
  readonly notifyConfig: {
    readonly enabled: boolean;
    readonly notifyOnStart: boolean;
    readonly notifyOnRestart: boolean;
    readonly notifyOnCrash: boolean;
    readonly channelsCount: number;
    readonly channels: readonly ProcessMonitorNotifyChannelStatus[];
  };
  readonly lastTestNotify?: ProcessMonitorNotifyTestResult;
};

const SAFE_WEBHOOK_PREFIXES = new Set([
  'api',
  'hook',
  'hooks',
  'webhook',
  'webhooks',
  'service',
  'services',
  'notify',
  'alert',
  'alerts',
  'incoming',
  'robot',
  'v1',
  'v2',
]);

export function maskNotifyTarget(target: string): string {
  const trimmed = target.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const segments = url.pathname.split('/').filter(Boolean);
    let safePath = '';
    const [first] = segments;
    if (first) {
      if (SAFE_WEBHOOK_PREFIXES.has(first.toLowerCase())) {
        safePath = segments.length > 1 ? `/${first}/***` : `/${first}`;
      } else {
        // Untrusted path segments (e.g. `/TOKEN/send` or `/bot123:secret/...`) may carry credentials.
        safePath = '/***';
      }
    }
    return `${url.protocol}//${url.host}${safePath}${url.search ? '?***' : ''}`;
  } catch {
    return trimmed.length <= 8 ? '***' : `${trimmed.slice(0, 4)}***${trimmed.slice(-2)}`;
  }
}

export function sanitizeNotifyError(error: unknown, rawTarget: string, maskedTarget: string): string {
  let message = error instanceof Error ? error.message : String(error);
  const trimmedTarget = rawTarget.trim();
  const replacement = maskedTarget || '***';
  if (trimmedTarget) {
    message = message.split(trimmedTarget).join(replacement);
    try {
      const parsed = new URL(trimmedTarget);
      if (parsed.href !== trimmedTarget) {
        message = message.split(parsed.href).join(replacement);
      }
    } catch {
      // Ignore non-URL targets; literal replacement already ran above.
    }
  }
  return message.replace(/https?:\/\/[^\s'"<>)\]]+/giu, (match) => maskNotifyTarget(match));
}

export function sanitizeTestNotifyForSnapshot(result: ProcessMonitorNotifyTestResult): ProcessMonitorNotifyTestResult {
  return {
    testedAt: result.testedAt,
    ok: result.ok,
    sentCount: result.sentCount,
    failedCount: result.failedCount,
    message: result.message,
    results: result.results.map((attempt) => ({
      index: attempt.index,
      type: attempt.type,
      target: maskNotifyTarget(attempt.target),
      ok: attempt.ok,
      ...(attempt.status !== undefined ? { status: attempt.status } : {}),
    })),
  };
}

function finiteCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function isStartupEvent(value: unknown): value is ProcessStartupEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return (event.reason === 'crash' || event.reason === 'restart') && typeof event.at === 'number' && Number.isFinite(event.at);
}

/** `YYYY-MM-DD` in the process zone, by the repository's date format (#1250). */
function formatDay(epochMs: number): string {
  return formatDateTime(epochMs, undefined, { part: 'date' });
}

/** One plugin owner's process statistics, persistence, notifications, and signal lifecycle. */
export class ProcessMonitor {
  readonly #config: ResolvedProcessMonitorConfig;
  readonly #stateFile: string;
  readonly #now: () => number;
  readonly #fetch: typeof fetch;
  readonly #startTime: number;
  #state: ProcessState = { restartCount: 0, crashCount: 0, totalUptime: 0 };
  #started = false;
  #startReason: StartupReason | undefined;
  #lastTestNotify: ProcessMonitorNotifyTestResult | undefined;
  #heartbeat?: ReturnType<typeof setInterval>;
  #signalHandlers?: { readonly sigterm: () => void; readonly sigint: () => void };
  #policyOverrides: {
    enabled?: boolean;
    notifyOnStart?: boolean;
    notifyOnRestart?: boolean;
    notifyOnCrash?: boolean;
  } = {};
  #alertThresholds: ProcessMonitorAlertPolicy = {
    heapWarnPercent: 85,
    rssWarnMb: 1024,
    eventLoopWarnMs: 50,
  };
  #prevCpuSample?: { readonly at: number; readonly userUs: number; readonly systemUs: number };
  #prevElu = performance.eventLoopUtilization();

  constructor(config: ProcessMonitorConfig = {}, options: ProcessMonitorOptions = {}) {
    this.#config = resolveProcessMonitorConfig(config);
    this.#stateFile = options.stateFile ?? path.join(process.cwd(), 'data', 'process-state.json');
    this.#now = options.now ?? Date.now;
    this.#fetch = options.fetch ?? fetch;
    this.#startTime = this.#now();
  }

  #effectiveEnabled(): boolean {
    return this.#policyOverrides.enabled ?? this.#config.enabled;
  }

  #effectiveNotifyOnStart(): boolean {
    return this.#policyOverrides.notifyOnStart ?? this.#config.notifyOnStart;
  }

  #effectiveNotifyOnRestart(): boolean {
    return this.#policyOverrides.notifyOnRestart ?? this.#config.notifyOnRestart;
  }

  #effectiveNotifyOnCrash(): boolean {
    return this.#policyOverrides.notifyOnCrash ?? this.#config.notifyOnCrash;
  }

  updatePolicy(patch: ProcessMonitorPolicyPatch): ProcessMonitorConsoleSnapshot {
    if (typeof patch.enabled === 'boolean') this.#policyOverrides.enabled = patch.enabled;
    if (typeof patch.notifyOnStart === 'boolean') this.#policyOverrides.notifyOnStart = patch.notifyOnStart;
    if (typeof patch.notifyOnRestart === 'boolean') this.#policyOverrides.notifyOnRestart = patch.notifyOnRestart;
    if (typeof patch.notifyOnCrash === 'boolean') this.#policyOverrides.notifyOnCrash = patch.notifyOnCrash;
    const clampThreshold = (val: unknown, fallback: number, min: number, max: number) =>
      typeof val === 'number' && Number.isFinite(val) ? Math.min(max, Math.max(min, Math.round(val))) : fallback;
    this.#alertThresholds = {
      heapWarnPercent: clampThreshold(patch.heapWarnPercent, this.#alertThresholds.heapWarnPercent, 10, 99),
      rssWarnMb: clampThreshold(patch.rssWarnMb, this.#alertThresholds.rssWarnMb, 64, 65_536),
      eventLoopWarnMs: clampThreshold(patch.eventLoopWarnMs, this.#alertThresholds.eventLoopWarnMs, 1, 10_000),
    };
    return this.getConsoleSnapshot();
  }

  get state(): Readonly<ProcessState> {
    return this.#state;
  }

  get started(): boolean {
    return this.#started;
  }

  start(): void {
    if (!this.#config.enabled || this.#started) return;
    this.#started = true;
    this.#loadState();
    void this.#detectStartupReason();

    const markCleanExit = () => {
      this.#state.cleanExit = true;
      this.#state.lastAliveTime = this.#now();
      this.#saveState();
    };
    const sigterm = () => markCleanExit();
    const sigint = () => markCleanExit();
    process.on('SIGTERM', sigterm);
    process.on('SIGINT', sigint);
    this.#signalHandlers = { sigterm, sigint };
    this.#installExitHook();
    this.#heartbeat = setInterval(() => {
      this.#state.lastAliveTime = this.#now();
      this.#saveState();
    }, HEARTBEAT_MS);
    this.#heartbeat.unref?.();
  }

  /**
   * `zhin stop` / `restart` end the instance through the gateway's shutdown message, not a signal,
   * and the plugin is disposed before the process exits. Exit code 0 is what tells that apart from
   * a crash, so the listener stays after `dispose()` and is only replaced by the next monitor.
   */
  #installExitHook(): void {
    const holder = globalThis as { [exitHookKey]?: (code: number) => void };
    const previous = holder[exitHookKey];
    if (previous) process.removeListener('exit', previous);
    const hook = (code: number): void => {
      // Only a file this process still owns; never recreate a removed one.
      if (code !== 0 || this.#state.lastPid !== process.pid || !fs.existsSync(this.#stateFile)) return;
      this.#state.cleanExit = true;
      this.#state.lastAliveTime = this.#now();
      this.#saveState();
    };
    holder[exitHookKey] = hook;
    process.on('exit', hook);
  }

  dispose(): void {
    clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
    if (this.#signalHandlers) {
      process.removeListener('SIGTERM', this.#signalHandlers.sigterm);
      process.removeListener('SIGINT', this.#signalHandlers.sigint);
      this.#signalHandlers = undefined;
    }
    this.#started = false;
  }

  /** Restarts / crashes detected within the last `windowMs`. */
  recentEvents(windowMs = DAY_MS): { readonly crashes: number; readonly restarts: number; readonly complete: boolean } {
    const now = this.#now();
    const from = now - windowMs;
    let crashes = 0;
    let restarts = 0;
    for (const event of this.#state.events ?? []) {
      if (event.at < from || event.at > now) continue;
      if (event.reason === 'crash') crashes += 1;
      else restarts += 1;
    }
    const since = this.#state.eventsSince;
    return { crashes, restarts, complete: since !== undefined && since <= from };
  }

  getStatus(locale?: Locale): ProcessMonitorStatusSnapshot {
    const memory = process.memoryUsage();
    const uptimeMs = Math.max(0, this.#now() - this.#startTime);
    const recent = this.recentEvents();
    return {
      pid: process.pid,
      uptime: formatUptime(uptimeMs, locale),
      uptimeMs,
      uptimeI18n: { 'zh-CN': formatUptime(uptimeMs, 'zh-CN'), en: formatUptime(uptimeMs, 'en') },
      startedAt: new Date(this.#startTime).toISOString(),
      startReason: this.#startReason ?? 'unknown',
      rssMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
      heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024),
      restartCount: this.#state.restartCount,
      crashCount: this.#state.crashCount,
      totalUptime: formatUptime(this.#state.totalUptime, locale),
      totalUptimeMs: this.#state.totalUptime,
      totalUptimeI18n: {
        'zh-CN': formatUptime(this.#state.totalUptime, 'zh-CN'),
        en: formatUptime(this.#state.totalUptime, 'en'),
      },
      trackingSince: this.#state.trackingSince === undefined ? '' : formatDay(this.#state.trackingSince),
      trackingSinceEstimated: this.#state.trackingSinceEstimated === true,
      crashesLast24h: recent.crashes,
      restartsLast24h: recent.restarts,
      last24hComplete: recent.complete,
      hostname: os.hostname(),
      platform: `${os.platform()}-${os.arch()}`,
      nodeVersion: process.version,
      healthy: this.#effectiveEnabled() && (this.#started || this.#state.crashCount === 0),
    };
  }

  getConsoleSnapshot(locale?: Locale): ProcessMonitorConsoleSnapshot {
    const base = this.getStatus(locale);
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const now = this.#now();
    const elapsedMs = this.#prevCpuSample ? Math.max(1, now - this.#prevCpuSample.at) : Math.max(1, base.uptimeMs);
    const deltaCpuMs = this.#prevCpuSample
      ? ((cpu.user - this.#prevCpuSample.userUs) + (cpu.system - this.#prevCpuSample.systemUs)) / 1000
      : (cpu.user + cpu.system) / 1000;
    this.#prevCpuSample = { at: now, userUs: cpu.user, systemUs: cpu.system };
    const cpuCores = Math.max(1, os.cpus().length || 1);
    const cpuUsagePct = Number(Math.min(100, Math.max(0, (deltaCpuMs / (elapsedMs * cpuCores)) * 100)).toFixed(1));
    const elu = performance.eventLoopUtilization(this.#prevElu);
    this.#prevElu = performance.eventLoopUtilization();
    const eventLoopUtilization = Number(Math.min(100, Math.max(0, (elu.utilization || 0) * 100)).toFixed(1));
    const eventLoopDelayMs = Number(Math.max(0, Math.min(1000, elu.active > 0 && elu.idle >= 0 ? (elu.utilization * 10) : 0)).toFixed(2));
    const rawHeapStats = v8.getHeapStatistics();
    const heapStats: ProcessMonitorHeapStats = {
      heapSizeLimitMb: Math.round(rawHeapStats.heap_size_limit / 1024 / 1024),
      totalPhysicalSizeMb: Math.round(rawHeapStats.total_physical_size / 1024 / 1024),
      totalAvailableSizeMb: Math.round(rawHeapStats.total_available_size / 1024 / 1024),
      mallocedMemoryMb: Math.round(rawHeapStats.malloced_memory / 1024 / 1024),
      peakMallocedMemoryMb: Math.round(rawHeapStats.peak_malloced_memory / 1024 / 1024),
      nativeContexts: rawHeapStats.number_of_native_contexts,
      detachedContexts: rawHeapStats.number_of_detached_contexts,
    };
    const heapSpaces: ProcessMonitorHeapSpace[] = v8.getHeapSpaceStatistics().map((space) => ({
      name: space.space_name,
      usedMb: Number((space.space_used_size / 1024 / 1024).toFixed(1)),
      sizeMb: Number((space.space_size / 1024 / 1024).toFixed(1)),
      availableMb: Number((space.space_available_size / 1024 / 1024).toFixed(1)),
    }));
    const rawRusage = typeof process.resourceUsage === 'function' ? process.resourceUsage() : undefined;
    const resourceUsage: ProcessMonitorResourceUsage | undefined = rawRusage
      ? {
          maxRssMb: Math.round(rawRusage.maxRSS / 1024),
          voluntaryContextSwitches: rawRusage.voluntaryContextSwitches,
          involuntaryContextSwitches: rawRusage.involuntaryContextSwitches,
          fsRead: rawRusage.fsRead,
          fsWrite: rawRusage.fsWrite,
        }
      : undefined;
    const [load1, load5, load15] = os.loadavg();
    const allEvents = this.#state.events ?? [];
    const recentFirst = [...allEvents]
      .reverse()
      .slice(0, 50)
      .map((event): ProcessMonitorEventEntry => ({
        reason: event.reason,
        at: event.at,
        iso: new Date(event.at).toISOString(),
      }));
    return {
      ...base,
      externalMb: Math.round(memory.external / 1024 / 1024),
      arrayBuffersMb: Math.round(memory.arrayBuffers / 1024 / 1024),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000),
      cpuUsagePct,
      cpuCores,
      cpuLoadAvg: [
        Number(load1.toFixed(2)),
        Number(load5.toFixed(2)),
        Number(load15.toFixed(2)),
      ],
      systemTotalMemMb: Math.round(os.totalmem() / 1024 / 1024),
      systemFreeMemMb: Math.round(os.freemem() / 1024 / 1024),
      eventLoopUtilization,
      eventLoopDelayMs,
      heapStats,
      heapSpaces,
      ...(resourceUsage ? { resourceUsage } : {}),
      alertPolicy: { ...this.#alertThresholds },
      events: recentFirst,
      eventsTotal: allEvents.length,
      eventsSince: this.#state.eventsSince === undefined ? '' : formatDay(this.#state.eventsSince),
      notifyConfig: {
        enabled: this.#effectiveEnabled(),
        notifyOnStart: this.#effectiveNotifyOnStart(),
        notifyOnRestart: this.#effectiveNotifyOnRestart(),
        notifyOnCrash: this.#effectiveNotifyOnCrash(),
        channelsCount: this.#config.notifyChannels.length,
        channels: this.#config.notifyChannels.map((channel, index) => ({
          index,
          type: channel.type,
          target: maskNotifyTarget(channel.target),
          configured: Boolean(channel.target?.trim()),
        })),
      },
      ...(this.#lastTestNotify ? { lastTestNotify: sanitizeTestNotifyForSnapshot(this.#lastTestNotify) } : {}),
    };
  }

  async testNotify(): Promise<ProcessMonitorNotifyTestResult> {
    const now = this.#now();
    const testedAt = new Date(now).toISOString();
    const channels = this.#config.notifyChannels;
    if (channels.length === 0) {
      const emptyResult: ProcessMonitorNotifyTestResult = {
        testedAt,
        ok: false,
        sentCount: 0,
        failedCount: 0,
        message: 'No notify channels configured',
        results: [],
      };
      this.#lastTestNotify = emptyResult;
      return emptyResult;
    }

    const memory = process.memoryUsage();
    const payload = {
      event: 'process_monitor_test',
      data: {
        reason: 'test',
        timestamp: testedAt,
        hostname: os.hostname(),
        pid: process.pid,
        platform: `${os.platform()}-${os.arch()}`,
        nodeVersion: process.version,
        uptimeMs: Math.max(0, now - this.#startTime),
        rssMb: Math.round(memory.rss / 1024 / 1024),
        heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
      },
    };

    const results: Array<{
      readonly index: number;
      readonly type: NotifyChannel['type'];
      readonly target: string;
      readonly ok: boolean;
      readonly status?: number;
      readonly error?: string;
    }> = [];
    let sentCount = 0;
    let failedCount = 0;

    for (let index = 0; index < channels.length; index += 1) {
      const channel = channels[index];
      const masked = maskNotifyTarget(channel.target);
      try {
        const response = await this.#fetch(channel.target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
        });
        await response.body?.cancel();
        if (response.ok) {
          sentCount += 1;
          results.push({ index, type: channel.type, target: masked, ok: true, status: response.status });
        } else {
          failedCount += 1;
          results.push({
            index,
            type: channel.type,
            target: masked,
            ok: false,
            status: response.status,
            error: `HTTP ${response.status}`,
          });
        }
      } catch (caught) {
        failedCount += 1;
        results.push({
          index,
          type: channel.type,
          target: masked,
          ok: false,
          error: sanitizeNotifyError(caught, channel.target, masked),
        });
      }
    }

    const result: ProcessMonitorNotifyTestResult = {
      testedAt,
      ok: failedCount === 0 && sentCount > 0,
      sentCount,
      failedCount,
      message: failedCount === 0
        ? `Sent to ${sentCount} channel(s)`
        : `Sent ${sentCount}, failed ${failedCount}`,
      results,
    };
    this.#lastTestNotify = result;
    return result;
  }

  formatStatus(locale?: Locale): string {
    const memory = process.memoryUsage();
    return [
      t(locale)('title'),
      '',
      t(locale)('pid', { pid: process.pid }),
      t(locale)('uptime', { duration: formatUptime(this.#now() - this.#startTime, locale) }),
      t(locale)('memory', { memory: Math.round(memory.heapUsed / 1024 / 1024) }),
      t(locale)('restarts', { count: this.#state.restartCount }),
      t(locale)('crashes', { count: this.#state.crashCount }),
      t(locale)('totalUptime', { duration: formatUptime(this.#state.totalUptime, locale) }),
      ...(this.#state.trackingSince === undefined ? [] : [t(locale)('since', {
        date: formatDay(this.#state.trackingSince),
        estimated: this.#state.trackingSinceEstimated ? t(locale)('sinceEstimated') : '',
      })]),
      ...(this.#state.eventsSince === undefined ? [] : [t(locale)('last24h', {
        crashes: this.recentEvents().crashes, restarts: this.recentEvents().restarts,
      })]),
      t(locale)('host', { host: os.hostname() }),
      t(locale)('platform', { platform: `${os.platform()}-${os.arch()}` }),
      `📦 Node: ${process.version}`,
    ].join('\n');
  }

  #loadState(): void {
    const now = this.#now();
    try {
      if (!fs.existsSync(this.#stateFile)) {
        this.#state = { restartCount: 0, crashCount: 0, totalUptime: 0, trackingSince: now, events: [], eventsSince: now };
        return;
      }
      const loaded = JSON.parse(fs.readFileSync(this.#stateFile, 'utf-8')) as Partial<ProcessState>;
      this.#state = {
        ...loaded,
        restartCount: finiteCount(loaded.restartCount),
        crashCount: finiteCount(loaded.crashCount),
        totalUptime: finiteCount(loaded.totalUptime),
        events: Array.isArray(loaded.events) ? loaded.events.filter(isStartupEvent) : [],
      };
      if (!Number.isFinite(this.#state.trackingSince)) {
        // Older files never recorded when counting began: the file's own age is the best bound.
        this.#state.trackingSince = this.#legacyTrackingStart(now);
        this.#state.trackingSinceEstimated = true;
      }
      if (!Number.isFinite(this.#state.eventsSince)) this.#state.eventsSince = now;
    } catch {
      this.#state = { restartCount: 0, crashCount: 0, totalUptime: 0, trackingSince: now, events: [], eventsSince: now };
    }
  }

  #legacyTrackingStart(fallback: number): number {
    try {
      const stat = fs.statSync(this.#stateFile);
      const born = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
      return born > 0 && born <= fallback ? Math.floor(born) : fallback;
    } catch {
      return fallback;
    }
  }

  #saveState(): void {
    try {
      fs.mkdirSync(path.dirname(this.#stateFile), { recursive: true });
      // Rename so a crash in the middle of a write never leaves a truncated file (and lost counters).
      const temporary = `${this.#stateFile}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(this.#state, null, 2));
      fs.renameSync(temporary, this.#stateFile);
    } catch {
      // Monitoring must not interrupt the host process.
    }
  }

  async #detectStartupReason(): Promise<void> {
    const now = this.#now();
    const { reason, uptime } = classifyStartup(this.#state, process.pid, now);
    this.#startReason = reason;
    if (reason === 'crash') this.#state.crashCount += 1;
    if (reason === 'restart') this.#state.restartCount += 1;
    if (reason !== 'start') {
      const kept = (this.#state.events ?? []).filter(event => event.at >= now - EVENT_RETENTION_MS);
      kept.push({ reason, at: now });
      this.#state.events = kept.slice(-MAX_EVENTS);
    }
    if (uptime) this.#state.totalUptime += uptime;
    this.#state.cleanExit = false;
    this.#state.lastPid = process.pid;
    this.#state.lastStartTime = now;
    this.#state.lastAliveTime = now;
    this.#saveState();

    const shouldNotify = reason === 'start'
      ? this.#config.notifyOnStart
      : reason === 'restart'
        ? this.#config.notifyOnRestart
        : this.#config.notifyOnCrash;
    if (!shouldNotify) return;

    const record = {
      reason,
      timestamp: new Date(now),
      hostname: os.hostname(),
      pid: process.pid,
      platform: `${os.platform()}-${os.arch()}`,
      nodeVersion: process.version,
      uptime,
      memory: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    };
    const body = JSON.stringify({ event: 'process_restart', data: record, stats: this.#state });
    await Promise.all(this.#config.notifyChannels.map(async (channel) => {
      const masked = maskNotifyTarget(channel.target);
      try {
        const response = await this.#fetch(channel.target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
        });
        await response.body?.cancel();
        if (!response.ok) logger.warn(`${reason} notification to ${masked} failed: HTTP ${response.status}`);
      } catch (caught) {
        // Notification failure must not interrupt monitoring, but a silent one hides missed alerts.
        logger.warn(`${reason} notification to ${masked} failed: ${sanitizeNotifyError(caught, channel.target, masked)}`);
      }
    }));
  }
}

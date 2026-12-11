import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EndpointRuntimeSummary } from '@zhin.js/core/runtime';
import type { ConsoleProcessSample } from '@zhin.js/console-protocol';

export type SystemOsMemory = {
  readonly freeMem: number;
  readonly totalMem: number;
};

export type SystemDiskUsage = {
  readonly totalBytes: number;
  readonly freeBytes: number;
  readonly usedBytes: number;
  readonly mount: string;
};

export type SystemStatusData = {
  readonly uptime: number;
  readonly memory: NodeJS.MemoryUsage | Record<string, number>;
  readonly osMemory?: SystemOsMemory;
  readonly cpu?: { readonly user: number; readonly system: number };
  readonly platform: string;
  readonly nodeVersion?: string;
  readonly runtime: 'node' | 'unknown';
  readonly pid?: number;
  readonly hostname?: string;
  readonly cpuCount?: number;
  readonly cpuModel?: string;
  readonly loadavg?: readonly [number, number, number];
  readonly disk?: SystemDiskUsage;
  readonly timestamp: string;
  /**
   * The same `memory` labeled as the instance process (#1250). `memory` and `process.memory` come
   * from one `process.memoryUsage()` call of this (instance) process; the gateway's own sample is in
   * `gateway.instance.status` → `gateway`.
   */
  readonly process?: ConsoleProcessSample;
};

/** Captures the process and operating-system values exposed by the Console status route. */
export function getSystemStatusData(): SystemStatusData {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const memory = safeProcessMemory();
    const uptime = process.uptime();
    const sample = instanceSample(memory, uptime);
    const hostname = safeOsHostname();
    const cpuInfo = safeOsCpuInfo();
    const loadavg = safeOsLoadavg();
    const disk = safeOsDiskUsage();
    return {
      uptime,
      memory,
      osMemory: safeOsMemory(),
      cpu: safeProcessCpu(),
      platform: process.platform,
      nodeVersion: process.version,
      runtime: 'node',
      pid: process.pid,
      ...(hostname !== undefined ? { hostname } : {}),
      ...(cpuInfo ? { cpuCount: cpuInfo.cpuCount, ...(cpuInfo.cpuModel !== undefined ? { cpuModel: cpuInfo.cpuModel } : {}) } : {}),
      ...(loadavg !== undefined ? { loadavg } : {}),
      ...(disk ? { disk } : {}),
      timestamp: new Date().toISOString(),
      ...(sample ? { process: sample } : {}),
    };
  }
  return {
    uptime: 0,
    memory: {},
    platform: 'unknown',
    runtime: 'unknown',
    timestamp: new Date().toISOString(),
  };
}

function instanceSample(memory: NodeJS.MemoryUsage | Record<string, number>, uptime: number): ConsoleProcessSample | undefined {
  const { rss, heapUsed, heapTotal, external, arrayBuffers } = memory as Partial<NodeJS.MemoryUsage>;
  if (typeof rss !== 'number' || typeof heapUsed !== 'number' || typeof heapTotal !== 'number') return undefined;
  return Object.freeze({
    role: 'instance' as const,
    pid: process.pid,
    uptime,
    memory: Object.freeze({
      rss, heapUsed, heapTotal,
      ...(typeof external === 'number' ? { external } : {}),
      ...(typeof arrayBuffers === 'number' ? { arrayBuffers } : {}),
    }),
    sampledAt: Date.now(),
  });
}

function safeProcessMemory(): NodeJS.MemoryUsage | Record<string, number> {
  try {
    return process.memoryUsage();
  } catch {
    return {};
  }
}

function safeProcessCpu(): { user: number; system: number } | undefined {
  try {
    return typeof process.cpuUsage === 'function' ? process.cpuUsage() : undefined;
  } catch {
    return undefined;
  }
}

function safeOsMemory(): SystemOsMemory | undefined {
  try {
    return { freeMem: os.freemem(), totalMem: os.totalmem() };
  } catch {
    return undefined;
  }
}

function safeOsHostname(): string | undefined {
  try {
    const value = os.hostname();
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function safeOsCpuInfo(): Readonly<{ cpuCount: number; cpuModel?: string }> | undefined {
  try {
    const cpus = os.cpus();
    if (!Array.isArray(cpus) || cpus.length === 0) return undefined;
    const model = cpus[0]?.model;
    return {
      cpuCount: cpus.length,
      ...(typeof model === 'string' && model.length > 0 ? { cpuModel: model } : {}),
    };
  } catch {
    return undefined;
  }
}

function safeOsLoadavg(): readonly [number, number, number] | undefined {
  try {
    const avg = os.loadavg();
    if (!Array.isArray(avg) || avg.length < 3) return undefined;
    const [m1, m5, m15] = avg;
    if (!Number.isFinite(m1) || !Number.isFinite(m5) || !Number.isFinite(m15)) return undefined;
    return Object.freeze([m1, m5, m15] as const);
  } catch {
    return undefined;
  }
}

function safeOsDiskUsage(): SystemDiskUsage | undefined {
  try {
    if (typeof fs.statfsSync !== 'function') return undefined;
    const cwd = process.cwd();
    const stat = fs.statfsSync(cwd);
    const totalBytes = stat.bsize * stat.blocks;
    const freeBytes = stat.bsize * stat.bavail;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    if (
      !Number.isFinite(totalBytes)
      || !Number.isFinite(freeBytes)
      || !Number.isFinite(usedBytes)
      || totalBytes <= 0
      || freeBytes < 0
    ) {
      return undefined;
    }
    const mount = path.parse(cwd).root || '/';
    return Object.freeze({
      totalBytes,
      freeBytes,
      usedBytes,
      mount,
    });
  } catch {
    return undefined;
  }
}

export type ConsoleStatsData = {
  readonly plugins: { readonly total: number; readonly active: number };
  readonly endpoints: { readonly total: number; readonly online: number };
  readonly uptime: number;
  /** Heap usage in MB, as consumed by the dashboard. */
  readonly memory: number;
  readonly runtime: 'node' | 'unknown';
};

type EndpointStatusView = Pick<EndpointRuntimeSummary, 'status'>;

export function buildConsoleStats(
  pluginCount: number,
  endpoints: readonly EndpointStatusView[],
): ConsoleStatsData {
  const status = getSystemStatusData();
  const heapUsed = typeof status.memory.heapUsed === 'number' ? status.memory.heapUsed : 0;
  return {
    plugins: { total: pluginCount, active: pluginCount },
    endpoints: {
      total: endpoints.length,
      online: endpoints.filter((endpoint) => endpoint.status === 'online').length,
    },
    uptime: status.uptime,
    memory: heapUsed / 1024 / 1024,
    runtime: status.runtime,
  };
}

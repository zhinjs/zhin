import { addTransport, parseLogLine, removeTransport, type LogTransport } from '@zhin.js/logger';
import {
  defineSystemLogTable,
  insertSystemLogRow,
  SYSTEM_LOG_TABLE,
  type ConfigDocumentPort,
  type DatabaseHost,
  type RuntimeConfigDocument,
} from '@zhin.js/plugin-runtime';

/**
 * Plugin Runtime 系统日志落库（console logs 页数据源，对齐 legacy
 * packages/im/zhin/src/log-transport.ts 的 DatabaseLogTransport，但面向
 * DatabaseHost 而非 legacy Plugin inject）。
 *
 * - 表在 host.start() 前 define（见 start-command）；
 * - write 只解析格式化行并 fire-and-forget 写库，host 未 started 时静默丢弃；
 * - 写库失败静默降级，绝不阻塞/炸掉日志路径。
 */

export interface SystemLogStoreConfig {
  /** 最大日志保留天数，默认 7 天 */
  readonly maxDays: number;
  /** 最大日志条数，默认 10000 条 */
  readonly maxRecords: number;
  /** 自动清理间隔（小时），默认 24 小时 */
  readonly cleanupInterval: number;
}

export const DEFAULT_SYSTEM_LOG_CONFIG: SystemLogStoreConfig = Object.freeze({
  maxDays: 7,
  maxRecords: 10_000,
  cleanupInterval: 24,
});

const ANSI_ESCAPE = String.fromCharCode(27);
const ANSI_REGEX = new RegExp(`${ANSI_ESCAPE}\\[[0-9;]*[mGKHF]`, 'g');
/** Accept persisted/older formatters without changing their existing contract (the current one goes through `parseLogLine`). */
const LOG_LINE_REGEX = /\[[\d-]+ [\d:.]+\] \[(\w+)\] \[([^\[\]]+)\]: ([\s\S]+)/;

const LEVEL_ALIASES: Readonly<Record<string, 'debug' | 'info' | 'warn' | 'error'>> = {
  dbg: 'debug',
  debug: 'debug',
  inf: 'info',
  info: 'info',
  wrn: 'warn',
  warn: 'warn',
  err: 'error',
  error: 'error',
};

export function mapFormattedLevel(raw: string): 'debug' | 'info' | 'warn' | 'error' | undefined {
  return LEVEL_ALIASES[raw.trim().toLowerCase()];
}

export class SystemLogDatabaseTransport implements LogTransport {
  private cleanupTimer?: NodeJS.Timeout;
  private readonly config: SystemLogStoreConfig;

  constructor(
    private readonly host: Pick<DatabaseHost, 'started' | 'models'>,
    config: Partial<SystemLogStoreConfig> = DEFAULT_SYSTEM_LOG_CONFIG,
  ) {
    this.config = Object.freeze({
      maxDays: config.maxDays ?? DEFAULT_SYSTEM_LOG_CONFIG.maxDays,
      maxRecords: config.maxRecords ?? DEFAULT_SYSTEM_LOG_CONFIG.maxRecords,
      cleanupInterval: config.cleanupInterval ?? DEFAULT_SYSTEM_LOG_CONFIG.cleanupInterval,
    });
  }

  write(formatted: string): void {
    // DefaultFormatter output (with or without the date, #1250), else an older format.
    const current = parseLogLine(formatted);
    const legacy = current ? undefined : formatted.replace(ANSI_REGEX, '').match(LOG_LINE_REGEX);
    if (!current && !legacy) return;
    const level = current
      ? (current.level === 'silent' ? undefined : current.level)
      : mapFormattedLevel(legacy![1] ?? '');
    if (!level) return; // OFF / 未识别级别不落库
    const name = current ? current.category ?? '' : legacy![2] ?? '';
    const row = {
      level,
      name,
      message: (current ? current.message : legacy![3] ?? '').trim(),
      source: name.split(':')[0] ?? name,
      timestamp: new Date(),
    };
    // host 未启动（或正在重启 generation）时模型不可用，静默丢弃。
    if (!this.host.started) return;
    void insertSystemLogRow(this.host, row).catch(() => {
      // 写库失败静默降级，避免日志存储失败影响主流程
    });
  }

  /** 启动定时清理（立即执行一次；host 未启动时当次跳过）。 */
  startCleanup(): void {
    if (this.cleanupTimer) return;
    void this.prune();
    this.cleanupTimer = setInterval(() => {
      void this.prune();
    }, this.config.cleanupInterval * 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  async prune(): Promise<void> {
    if (!this.host.started) return;
    const model = this.host.models.get(SYSTEM_LOG_TABLE);
    if (!model) return;
    try {
      // 1. 按时间清理：删除超过 maxDays 天的日志
      const cutoff = new Date(Date.now() - this.config.maxDays * 24 * 60 * 60 * 1000);
      await model.delete().where({ timestamp: { $lt: cutoff } });
      // 2. 按数量清理：超过 maxRecords 时删除最旧的（JS 侧排序，
      //    wrapped DatabaseHostModel 不暴露 orderBy/limit）。
      // Count in the database when the model supports it, so the common under-limit case loads no rows.
      const total = await model.count?.();
      if (total !== undefined && total <= this.config.maxRecords) return;
      const rows = await model.select('id', 'timestamp');
      if (rows.length > this.config.maxRecords) {
        const sorted = [...rows].sort((a, b) => toTime(a.timestamp) - toTime(b.timestamp));
        const idsToDelete = sorted
          .slice(0, rows.length - this.config.maxRecords)
          .map((row) => row.id)
          .filter((id) => id != null);
        if (idsToDelete.length > 0) {
          const DELETE_BATCH_SIZE = 500;
          for (let offset = 0; offset < idsToDelete.length; offset += DELETE_BATCH_SIZE) {
            const batch = idsToDelete.slice(offset, offset + DELETE_BATCH_SIZE);
            await model.delete().where({ id: { $in: batch } });
          }
        }
      }
    } catch {
      // 清理失败静默降级
    }
  }
}

function toTime(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const parsed = new Date(String(value)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export interface SystemLogTransportRegistry {
  add(transport: LogTransport): void;
  remove(transport: LogTransport): void;
}

const rootLoggerTransports: SystemLogTransportRegistry = Object.freeze({
  add: addTransport,
  remove: removeTransport,
});

/** Owns the database log transport and its cleanup timer for one process composition. */
export class SystemLogStore {
  readonly #transport: SystemLogDatabaseTransport;
  readonly #registry: SystemLogTransportRegistry;
  #disposed = false;

  constructor(
    host: DatabaseHost,
    config: Partial<SystemLogStoreConfig> = DEFAULT_SYSTEM_LOG_CONFIG,
    registry: SystemLogTransportRegistry = rootLoggerTransports,
  ) {
    defineSystemLogTable(host);
    this.#transport = new SystemLogDatabaseTransport(host, config);
    this.#registry = registry;
    this.#registry.add(this.#transport);
    this.#transport.startCleanup();
  }

  /** Runs one cleanup pass now; a no-op until the database host has started. */
  prune(): Promise<void> {
    return this.#disposed ? Promise.resolve() : this.#transport.prune();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#transport.stopCleanup();
    this.#registry.remove(this.#transport);
  }
}

/** 从 Runtime 配置文档读取 `log.*` 清理策略（对齐 legacy AppConfig.log），缺省用默认值。 */
export async function resolveSystemLogConfig(
  config: RuntimeConfigDocument | ConfigDocumentPort,
): Promise<SystemLogStoreConfig> {
  const document = isConfigDocumentPort(config) ? (await config.read()).document : config;
  const raw = document && typeof document === 'object'
    ? (document as Record<string, unknown>).log
    : undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SYSTEM_LOG_CONFIG;
  const value = raw as Record<string, unknown>;
  return Object.freeze({
    maxDays: positiveNumber(value.maxDays) ?? DEFAULT_SYSTEM_LOG_CONFIG.maxDays,
    maxRecords: positiveNumber(value.maxRecords) ?? DEFAULT_SYSTEM_LOG_CONFIG.maxRecords,
    cleanupInterval: positiveNumber(value.cleanupInterval) ?? DEFAULT_SYSTEM_LOG_CONFIG.cleanupInterval,
  });
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isConfigDocumentPort(value: unknown): value is ConfigDocumentPort {
  return Boolean(value && typeof value === 'object'
    && typeof (value as Partial<ConfigDocumentPort>).read === 'function');
}

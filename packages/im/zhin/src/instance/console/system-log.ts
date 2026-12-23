import { AsyncResource } from 'node:async_hooks';
import { addTransport, maskLogSecrets, parseLogLine, removeTransport, type LogTransport } from '@zhin.js/logger';
import {
  defineSystemLogTable,
  insertSystemLogRow,
  SYSTEM_LOG_TABLE,
  type ConfigDocumentPort,
  type DatabaseHost,
  type RuntimeConfigDocument,
} from '@zhin.js/kernel';

/**
 * Plugin Runtime 系统日志落库（console logs 页数据源，对齐 legacy
 * packages/im/zhin/src/log-transport.ts 的 DatabaseLogTransport，但面向
 * DatabaseHost 而非 legacy Plugin inject）。
 *
 * - 表在 host.start() 前 define（见 start-command）；
 * - write 只解析格式化行并放进缓冲，攒一小段时间后在一个事务里批量写库（每条消息都会
 *   产生日志，逐行自动提交的写库开销最大）；host 未 started 时静默丢弃；
 * - 入库前用 `maskLogSecrets` 打码（与网关收集实例输出同一套规则）：表里的行对 `status.view`
 *   用户可读，插件误打的令牌、密钥不能原样落库；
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

/** 缓冲多久写一次库（ms）。 */
export const SYSTEM_LOG_FLUSH_DELAY_MS = 500;
/** 一个事务最多写多少行；缓冲到这么多就立即写。 */
export const SYSTEM_LOG_FLUSH_BATCH = 200;
/** 逐行写时连续失败这么多行就丢掉这批剩下的行。 */
const SYSTEM_LOG_MAX_ROW_FAILURES = 3;
/** 库写不动时最多缓冲多少行，超出丢弃最旧的。 */
export const SYSTEM_LOG_MAX_PENDING = 5_000;

type SystemLogRow = Record<string, unknown>;

/** Dialects whose Database Host `transaction` works; the others throw, so their rows go one by one. */
const TRANSACTIONAL_DIALECTS: ReadonlySet<string> = new Set(['sqlite', 'mysql', 'pg']);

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
  #pending: SystemLogRow[] = [];
  #flushTimer?: NodeJS.Timeout;
  #flushChain: Promise<void> = Promise.resolve();
  /**
   * Flushes run in the context the transport was created in, never in the async context of the
   * code that logged (which may be inside a database transaction that has closed by then).
   */
  readonly #scope = new AsyncResource('SystemLogFlush');

  constructor(
    private readonly host: Pick<DatabaseHost, 'started' | 'models'> & Partial<Pick<DatabaseHost, 'transaction' | 'dialect'>>,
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
    const name = maskLogSecrets(current ? current.category ?? '' : legacy![2] ?? '');
    const row = {
      level,
      name,
      message: maskLogSecrets((current ? current.message : legacy![3] ?? '').trim()),
      source: name.split(':')[0] ?? name,
      timestamp: new Date(),
    };
    // host 未启动（或正在重启 generation）时模型不可用，静默丢弃。
    if (!this.host.started) return;
    this.#pending.push(row);
    if (this.#pending.length > SYSTEM_LOG_MAX_PENDING) {
      this.#pending.splice(0, this.#pending.length - SYSTEM_LOG_MAX_PENDING);
    }
    this.#scheduleFlush(this.#pending.length >= SYSTEM_LOG_FLUSH_BATCH ? 0 : SYSTEM_LOG_FLUSH_DELAY_MS);
  }

  /** Rows written but not yet stored. */
  get pendingRows(): number {
    return this.#pending.length;
  }

  /** Writes every buffered row now; resolves once they are stored (or dropped on failure). */
  flush(): Promise<void> {
    if (this.#flushTimer) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
    }
    // Chained, so batches reach the table in the order they were logged.
    const run = this.#flushChain.then(() => this.#drain());
    this.#flushChain = run;
    return run;
  }

  async #drain(): Promise<void> {
    while (this.#pending.length > 0) {
      await this.#writeBatch(this.#pending.splice(0, SYSTEM_LOG_FLUSH_BATCH));
    }
  }

  #scheduleFlush(delay: number): void {
    if (this.#flushTimer) {
      if (delay > 0) return;
      clearTimeout(this.#flushTimer);
    }
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      this.#scope.runInAsyncScope(() => { void this.flush(); });
    }, delay);
    this.#flushTimer.unref();
  }

  async #writeBatch(rows: readonly SystemLogRow[]): Promise<void> {
    // host 停止或重启 generation 时模型不可用，这批静默丢弃（与逐行写时一致）。
    if (!this.host.started) return;
    const transaction = this.host.transaction?.bind(this.host);
    if (transaction && rows.length > 1 && TRANSACTIONAL_DIALECTS.has(this.host.dialect ?? '')) {
      try {
        await transaction(async tx => {
          const model = tx.model(SYSTEM_LOG_TABLE);
          for (const row of rows) await model.insert(row);
        });
        return;
      } catch {
        // 整批回滚（如某一行超长）：逐行重写，只丢写不进去的那一行，与逐行写时一致。
      }
    }
    // 连续几行都写不进去说明库本身不可用（不是某一行的问题），丢掉这批，别让每行各等一次超时。
    let failures = 0;
    for (const row of rows) {
      if (!this.host.started) return;
      try {
        if (!await insertSystemLogRow(this.host, row)) return;
        failures = 0;
      } catch {
        // 写库失败静默降级，避免日志存储失败影响主流程
        if (++failures >= SYSTEM_LOG_MAX_ROW_FAILURES) return;
      }
    }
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

  /** Stops the cleanup timer and stores what is still buffered. */
  async close(): Promise<void> {
    this.stopCleanup();
    await this.flush();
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

  /** Unhooks the transport, then stores the buffered rows (call before the database stops). */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#registry.remove(this.#transport);
    await this.#transport.close();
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

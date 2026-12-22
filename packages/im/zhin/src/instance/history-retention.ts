import { formatCompact, getLogger } from '@zhin.js/logger';
import { INBOX_TABLE_MESSAGE, INBOX_TABLE_REACTION, pruneRowsByAge, type DatabaseHost } from '@zhin.js/kernel';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Chat history the instance owns; the Agent prunes its own messages (`installAgentPersistence`). */
const HISTORY_TABLES: readonly (readonly [table: string, timeField: string])[] = [
  ['conversation_events', 'time'],
  [INBOX_TABLE_MESSAGE, 'created_at'],
  [INBOX_TABLE_REACTION, 'created_at'],
];

/** `database.historyRetentionDays`; undefined (the default) keeps chat history forever. */
export function resolveHistoryRetentionDays(document: unknown): number | undefined {
  const database = document && typeof document === 'object' ? (document as Record<string, unknown>).database : undefined;
  const value = database && typeof database === 'object' ? (database as Record<string, unknown>).historyRetentionDays : undefined;
  // An unset `${VAR}` expands to an empty string: not configured.
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return undefined;
  const days = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(days) || days <= 0) {
    throw new TypeError('数据库配置 database.historyRetentionDays 必须是正整数（天）；不清理聊天历史时删掉这一项');
  }
  return days;
}

/** Deletes chat history older than the configured days, at start and then hourly. */
export class HistoryRetention {
  readonly #abort = new AbortController();
  #timer?: NodeJS.Timeout;
  #running?: Promise<void>;

  constructor(
    private readonly host: Pick<DatabaseHost, 'started' | 'models' | 'dialect'>,
    private readonly days: number | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    if (this.days === undefined || this.#timer || this.#abort.signal.aborted) return;
    if (!['sqlite', 'mysql', 'pg'].includes(this.host.dialect)) return;
    void this.prune();
    this.#timer = setInterval(() => { void this.prune(); }, HOUR_MS);
    this.#timer.unref();
  }

  /** One pass; joins the pass already running. Failures are logged and retried at the next one. */
  prune(): Promise<void> {
    return this.#running ??= this.#run().finally(() => { this.#running = undefined; });
  }

  /** Stops after the batch in progress; call before the database stops. */
  async dispose(): Promise<void> {
    this.#abort.abort();
    if (this.#timer) clearInterval(this.#timer);
    await this.#running;
  }

  async #run(): Promise<void> {
    if (this.days === undefined) return;
    const before = this.now() - this.days * DAY_MS;
    const logger = getLogger('Database');
    for (const [table, timeField] of HISTORY_TABLES) {
      const model = this.host.started && !this.#abort.signal.aborted ? this.host.models.get(table) : undefined;
      if (!model) continue;
      try {
        const rows = await pruneRowsByAge(model, { timeField, before, signal: this.#abort.signal });
        if (rows > 0) logger.info(formatCompact({ op: 'history_prune', table, rows, days: this.days }));
      } catch (error) {
        logger.warn(formatCompact({ op: 'history_prune', table, status: 'failed', error: error instanceof Error ? error.message : String(error) }));
      }
    }
  }
}

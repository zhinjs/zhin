import type { DatabaseHostModel } from './database-host.js';

/** Rows read (and at most deleted) per statement: large enough to finish, small enough not to stall replies. */
export const ROW_RETENTION_BATCH = 500;
/** Pause between batches; SQLite runs on the main thread. */
const ROW_RETENTION_PAUSE_MS = 10;

export interface PruneRowsOptions<Row extends Record<string, unknown> = Record<string, unknown>> {
  /** Column holding the row's time in epoch milliseconds. */
  readonly timeField: string;
  /** Rows older than this (epoch ms) are deleted. */
  readonly before: number;
  /** Other columns `onDeleted` needs. */
  readonly fields?: readonly string[];
  readonly onDeleted?: (rows: readonly Row[]) => void;
  readonly signal?: AbortSignal;
  readonly batchSize?: number;
}

/**
 * Deletes a history table's expired rows, oldest `id` first, in small batches. For append-only
 * tables with an auto-increment `id`: it stops at the first batch without an expired row, so a run
 * with little to delete reads a batch or two and never scans the table. Rows without a time (0) are kept.
 */
export async function pruneRowsByAge(
  model: Pick<DatabaseHostModel, 'select' | 'delete'>,
  options: PruneRowsOptions,
): Promise<number> {
  const { timeField, before, signal, batchSize = ROW_RETENTION_BATCH } = options;
  let deleted = 0;
  let after = 0;
  while (!signal?.aborted) {
    const rows = await model.select(...['id', timeField, ...(options.fields ?? [])]).where({ id: { $gt: after } }).orderBy('id', 'ASC').limit(batchSize);
    const expired = rows.filter(row => Number(row[timeField]) > 0 && Number(row[timeField]) < before);
    if (expired.length === 0) break;
    const last = Number(rows.at(-1)!.id);
    await model.delete().where({ id: { $gt: after, $lte: last }, [timeField]: { $gt: 0, $lt: before } });
    after = last;
    deleted += expired.length;
    options.onDeleted?.(expired);
    if (rows.length < batchSize) break;
    await new Promise(resolve => { setTimeout(resolve, ROW_RETENTION_PAUSE_MS); });
  }
  return deleted;
}

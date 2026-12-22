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
 * tables with an auto-increment `id`: it stops at the first batch that holds a row still in range,
 * so a run with little to delete reads one batch and never scans the table. Rows stored out of time
 * order go once the rows before them are gone.
 */
export async function pruneRowsByAge(
  model: Pick<DatabaseHostModel, 'select' | 'delete'>,
  options: PruneRowsOptions,
): Promise<number> {
  const { timeField, before, signal, batchSize = ROW_RETENTION_BATCH } = options;
  let deleted = 0;
  while (!signal?.aborted) {
    const rows = await model.select(...['id', timeField, ...(options.fields ?? [])]).where({}).orderBy('id', 'ASC').limit(batchSize);
    const expired = rows.filter(row => Number(row[timeField]) < before);
    if (expired.length === 0) break;
    await model.delete().where({ id: { $lte: Number(expired.at(-1)!.id) }, [timeField]: { $lt: before } });
    deleted += expired.length;
    options.onDeleted?.(expired);
    if (expired.length < rows.length || rows.length < batchSize) break;
    await new Promise(resolve => { setTimeout(resolve, ROW_RETENTION_PAUSE_MS); });
  }
  return deleted;
}

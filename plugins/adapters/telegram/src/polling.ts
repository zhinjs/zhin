/**
 * Telegram long-polling loop for getUpdates.
 */
import { formatCompact, getLogger } from '@zhin.js/logger';
import { sleep } from 'zhin.js';
import type { TelegramUpdate } from './protocol.js';

const logger = getLogger('telegram');
const RETRY_DELAY_MS = 2_000;
const BACKOFF_DELAY_MS = 10_000;
const MAX_CONSECUTIVE_FAILURES = 5;
const MAX_POISON_UPDATE_RETRIES = 3;
const DEFAULT_POLL_TIMEOUT_SEC = 30;

export interface TelegramPollingHost {
  readonly allowedUpdates: readonly string[];
  callApi<T>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T>;
  getUpdateOffset(): number;
  setUpdateOffset(offset: number): void;
  handleUpdate(update: TelegramUpdate): void | Promise<void>;
  setPollingHealthy?(healthy: boolean): void;
}

export async function runTelegramPollLoop(
  host: TelegramPollingHost,
  abortSignal: AbortSignal,
): Promise<void> {
  let consecutiveFailures = 0;
  let failedUpdateId: number | undefined;
  let updateFailures = 0;
  while (!abortSignal.aborted) {
    try {
      const updates = await host.callApi<TelegramUpdate[]>('getUpdates', {
        offset: host.getUpdateOffset() || undefined,
        timeout: DEFAULT_POLL_TIMEOUT_SEC,
        allowed_updates: host.allowedUpdates,
      }, abortSignal);
      host.setPollingHealthy?.(true);
      let handledAny = false;
      let skippedPoison = false;
      for (const update of updates) {
        // A transport may resolve after cancellation; never admit that late batch.
        if (abortSignal.aborted) return;
        if (update.update_id < host.getUpdateOffset()) continue;
        try {
          await host.handleUpdate(update);
          // Acknowledgement follows successful framework admission, never receipt.
          host.setUpdateOffset(update.update_id + 1);
          failedUpdateId = undefined;
          updateFailures = 0;
          handledAny = true;
        } catch (updateErr) {
          if (abortSignal.aborted) return;
          if (failedUpdateId === update.update_id) {
            updateFailures += 1;
          } else {
            failedUpdateId = update.update_id;
            updateFailures = 1;
          }
          if (updateFailures >= MAX_POISON_UPDATE_RETRIES) {
            logger.error(formatCompact({
              op: 'poll_skip_poison_update',
              update_id: update.update_id,
              attempts: updateFailures,
              error: updateErr instanceof Error ? updateErr.message : String(updateErr),
            }));
            host.setUpdateOffset(update.update_id + 1);
            failedUpdateId = undefined;
            updateFailures = 0;
            skippedPoison = true;
            continue;
          }
          throw updateErr;
        }
      }
      if (!skippedPoison || handledAny) {
        consecutiveFailures = 0;
      }
    } catch (err) {
      if (abortSignal.aborted) return;
      host.setPollingHealthy?.(false);
      consecutiveFailures += 1;
      logger.error(formatCompact({
        op: 'poll',
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }));
      // 不在退避后清零：对端持续挂时清零会让重试固定打满 RETRY_DELAY_MS，
      // 保持计数才能让 BACKOFF_DELAY_MS 持续生效（成功时上面才清零）。
      // An abort ends the wait early; the loop condition then stops polling.
      await sleep(
        consecutiveFailures >= MAX_CONSECUTIVE_FAILURES ? BACKOFF_DELAY_MS : RETRY_DELAY_MS,
        abortSignal,
      ).catch(() => undefined);
    }
  }
}


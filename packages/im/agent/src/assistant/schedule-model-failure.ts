/**
 * #1250 b40 schedule-failed-run-marked-ok / empty-reply-fallback-misleading: a schedule run whose
 * model request failed is retried later when the model service was only temporarily unavailable,
 * and its recipient is told which job did not run and what happens next (not "check your network",
 * which they cannot do).
 */
import { createTranslator, type Locale } from '@zhin.js/kernel';
import type { ScheduleModelFailure } from '../schedule-domain/model-failure.js';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

/** Delays of the automatic retries after a transient model failure: about 5, then 10 minutes. */
export const SCHEDULE_MODEL_RETRY_DELAYS_MS: readonly number[] = Object.freeze([5 * 60_000, 10 * 60_000]);

const messages = createTranslator({ "zh-CN": localeZhCN.assistant["schedule-model-failure"], en: localeEn.assistant["schedule-model-failure"] });

function problem(locale: Locale | undefined, kind: string): string {
  if (kind === 'network' || kind === 'server') return messages(locale)(kind);
  if (kind === 'timeout' || kind === 'no_response') return messages(locale)('timeout');
  return messages(locale)('other', { kind });
}

/**
 * The recipient's notice for a schedule run that failed on its model request. `retryInMs`: the next
 * automatic retry; otherwise `retries` says how many were already made (0: none will be made).
 */
export function scheduleModelFailureNotice(locale: Locale | undefined, input: Readonly<{
  label: string;
  failure: ScheduleModelFailure;
  turnId: string;
  retryInMs?: number;
  retries: number;
}>): string {
  const service = input.failure.service?.trim()
    ? messages(locale)('service', { name: input.failure.service.trim() })
    : messages(locale)('serviceUnnamed');
  const common = { label: input.label, service, problem: problem(locale, input.failure.kind) };
  if (input.retryInMs !== undefined) {
    return messages(locale)('willRetry', { ...common, minutes: Math.max(1, Math.round(input.retryInMs / 60_000)) });
  }
  return input.retries > 0
    ? messages(locale)('gaveUp', { ...common, retries: input.retries, turn: input.turnId })
    : messages(locale)('noRetry', { ...common, turn: input.turnId });
}

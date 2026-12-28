import type { ConsoleEngagementSummary } from '@zhin.js/console';
import type { EngagementSummary } from '@zhin.js/harness';

/** The journal's summary plus the roster field the Console protocol requires. */
export type ConsoleEngagementSummaryView = EngagementSummary & Pick<ConsoleEngagementSummary, 'participants'>;

/**
 * The journal names an engagement's agents `actors`; the Console protocol requires them as
 * `participants`. People and system senders are in neither list. `actors` stays for existing readers.
 */
export function engagementSummaryView(summary: EngagementSummary): ConsoleEngagementSummaryView {
  return { ...summary, participants: summary.actors };
}

/**
 * Display model of an engagement. The Host serves the harness journal's own summary (`venue` as
 * `{ kind, id }`, `actors`, `hops` as the list of hops, tokens in `consumed`), while the Console
 * protocol declares strings and counters; both shapes read into the same fields here.
 */
export interface EngagementSummaryView {
  readonly engagementId: string;
  readonly status: string;
  readonly venue?: string;
  readonly participants: readonly string[];
  readonly hops?: number;
  readonly turns?: number;
  readonly tokensUsed?: number;
  readonly wallClockMs?: number;
  readonly stopReason?: string;
}

export interface BoardEntryView {
  readonly key: string;
  readonly version: number;
  readonly author: unknown;
  readonly value: unknown;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
const counter = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => text(item) !== undefined) : [];

/** Anything that is not an array reads as an empty list. */
export const recordsOf = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record) : [];

export function venueLabel(venue: unknown): string | undefined {
  if (typeof venue === 'string') return venue || undefined;
  const { kind, id } = record(venue);
  return text(kind) && text(id) ? `${String(kind)}:${String(id)}` : undefined;
}

export function engagementSummaryView(raw: unknown): EngagementSummaryView {
  const summary = record(raw);
  const consumed = record(summary.consumed);
  const participants = texts(summary.participants);
  const startedAt = counter(summary.startedAt);
  const endedAt = counter(summary.endedAt);
  return {
    engagementId: String(summary.engagementId ?? ''),
    status: text(summary.status) ?? 'unknown',
    venue: venueLabel(summary.venue),
    participants: participants.length > 0 ? participants : texts(summary.actors),
    hops: Array.isArray(summary.hops) ? summary.hops.length : counter(summary.hops),
    turns: counter(summary.turns),
    tokensUsed: counter(summary.tokensUsed) ?? counter(consumed.tokens),
    wallClockMs: counter(summary.wallClockMs)
      ?? (startedAt !== undefined && endedAt !== undefined ? endedAt - startedAt : undefined),
    stopReason: text(summary.stopReason) ?? text(summary.reason),
  };
}

/** Protocol entries carry `value` / `updatedBy`, the journal's carry `content` / `author`. */
export function boardEntryView(entry: Record<string, unknown>): BoardEntryView {
  return {
    key: String(entry.key ?? ''),
    version: counter(entry.version) ?? 1,
    author: entry.updatedBy ?? entry.author,
    value: 'value' in entry ? entry.value : entry.content,
  };
}

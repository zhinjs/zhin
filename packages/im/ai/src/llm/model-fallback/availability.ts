import {
  ProviderRequestError,
  classifyProviderError,
  type ProviderErrorClassification,
} from "../provider-resilience.js";
import { ProviderProtocolError } from "../../providers/errors.js";

/** Two endpoints belong to the same service account pool (same service + same model, different account). */
export function samePool(a: ModelFallbackEndpoint, b: ModelFallbackEndpoint): boolean {
  return Boolean(a.serviceId && b.serviceId && a.serviceId === b.serviceId && a.model === b.model);
}

/** Failure classes that switch to the next fallback. */
/** `context_overflow`: a fallback in use no longer fits the growing context, so the next one takes over. */
/** `network` / `server`: the selected model's same-model retries were used up (#1250 fallback-skips-network-and-5xx). */
/**
 * `invalid_response`: the interjection judge's answer was unusable (ADR 0066 D2). Only that judge
 * switches on it (it has no side effects to repeat); it never marks a model unavailable.
 */
/**
 * `unsupported_parameter`: a fallback candidate rejected a request option it does not support;
 * switches to the next fallback without marking the candidate globally unavailable.
 */
/**
 * `rate_limit`: a 429 of one account switches only to another account of the same service pool
 * (same model); without one the same-model retries of `provider-resilience` handle it.
 */
export type ModelFallbackReason = "quota_exhausted" | "billing" | "auth" | "rate_limit" | "timeout" | "network" | "server" | "context_overflow" | "invalid_response" | "unsupported_parameter";

/** User-visible note for a turn answered by a fallback model. */
export const MODEL_FALLBACK_NOTICE = "本轮由备用模型回答";
/** User-visible note for a turn answered by another account (key) of the same service, same model. */
export const ACCOUNT_FALLBACK_NOTICE = "本轮由同服务商备用账号回答";

/** The note for a switch from `from` to `to`: same service and model is an account switch. */
export function fallbackNotice(from: ModelFallbackEndpoint, to: ModelFallbackEndpoint): ModelFallbackNotice {
  return samePool(from, to) ? ACCOUNT_FALLBACK_NOTICE : MODEL_FALLBACK_NOTICE;
}
export type ModelFallbackNotice = typeof MODEL_FALLBACK_NOTICE | typeof ACCOUNT_FALLBACK_NOTICE;

/** Cooldown for a non-daily quota without a provider reset hint. */
export const QUOTA_FALLBACK_COOLDOWN_MS = 60 * 60_000;
/** Cooldown for an account out of credit; credit is added by a person, not a clock. */
export const BILLING_FALLBACK_COOLDOWN_MS = 60 * 60_000;
/** Cooldown for a rejected credential; a fixed key is picked up after this. */
export const AUTH_FALLBACK_COOLDOWN_MS = 15 * 60_000;
/** Cooldown of a rate-limited (429) account without a provider `Retry-After` when its pool has another account. */
export const RATE_LIMIT_ACCOUNT_COOLDOWN_MS = 60_000;
/** Cooldown after repeated timeouts: short, a slow model usually recovers soon. */
export const TIMEOUT_FALLBACK_COOLDOWN_MS = 5 * 60_000;
/** Cooldown after several operations gave up on a model for network errors / 5xx (same as timeouts). */
export const TRANSIENT_FALLBACK_COOLDOWN_MS = TIMEOUT_FALLBACK_COOLDOWN_MS;
/** Consecutive timeouts of one account + model within one operation before the next attempt switches (#1270). */
export const CONSECUTIVE_TIMEOUTS_TO_SWITCH = 2;
/** Distinct operations that must hit the timeout threshold before a model is skipped globally. */
export const TIMEOUT_GLOBAL_OPERATIONS = 2;
/** Window in which those operations must fall. */
export const TIMEOUT_GLOBAL_WINDOW_MS = 2 * 60_000;
/** Provider reset hints longer than this are capped (a broken header must not park a model for weeks). */
export const MAX_FALLBACK_SKIP_MS = 48 * 60 * 60_000;

export function classify(error: unknown): ProviderErrorClassification {
  return error instanceof ProviderRequestError
    ? { ...classifyProviderError(error.cause), kind: error.kind }
    : classifyProviderError(error);
}

/**
 * The failure class a fallback chain acts on: the resilience layer's final kind when it gave up
 * (`ProviderRequestError`), with the reset hints of the provider error underneath it. Used by the
 * purpose fallback port and the interjection judge chain (ADR 0066 D2).
 */
export function classifyFallbackFailure(error: unknown): ProviderErrorClassification {
  return classify(error);
}

/**
 * The switching class of a failed request, or `undefined` when it does not switch
 * by itself (timeouts switch only when repeated, see {@link createFallbackCompletionPort}).
 */
export function modelFallbackFailure(
  error: unknown
):
  | (ProviderErrorClassification & { readonly kind: Exclude<ModelFallbackReason, "timeout"> })
  | undefined {
  const classification = classify(error);
  const switching = classification.kind === "quota_exhausted" || classification.kind === "billing"
    || (classification.kind === "auth" && classification.credential === true);
  return switching
    ? (classification as ProviderErrorClassification & { readonly kind: Exclude<ModelFallbackReason, "timeout"> })
    : undefined;
}

const PACIFIC = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Wall-clock fields of `at` in America/Los_Angeles, as if they were UTC. */
function pacificWallClock(at: number): number {
  const parts = Object.fromEntries(
    PACIFIC.formatToParts(new Date(at)).map((part) => [part.type, part.value])
  );
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
}

/** The next 00:00 in America/Los_Angeles after `now` (DST aware). */
export function nextPacificMidnight(now: number): number {
  const wall = new Date(pacificWallClock(now));
  const midnightWall = Date.UTC(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate() + 1
  );
  // Offset (wall - utc) at the target instant; one refinement covers a DST change in between.
  let candidate = midnightWall - (pacificWallClock(now) - now);
  candidate = midnightWall - (pacificWallClock(candidate) - candidate);
  return candidate;
}

/** When a model that failed with `failure` may be tried again. */
export function modelFallbackResetAt(
  failure: Pick<ProviderErrorClassification, "kind" | "retryAfterMs" | "quotaWindow">,
  now: number
): number {
  if (failure.retryAfterMs !== undefined && failure.retryAfterMs > 0 && failure.quotaWindow !== "day") {
    return now + Math.min(failure.retryAfterMs, MAX_FALLBACK_SKIP_MS);
  }
  if (failure.kind === "quota_exhausted") {
    if (failure.quotaWindow === "day") {
      // A per-day hint (Groq's rolling window) is honoured; Gemini's `retryDelay` is not
      // meaningful for a daily quota, which resets at Pacific midnight.
      return failure.retryAfterMs !== undefined && failure.retryAfterMs > 0
        ? Math.min(now + failure.retryAfterMs, nextPacificMidnight(now))
        : nextPacificMidnight(now);
    }
    return now + QUOTA_FALLBACK_COOLDOWN_MS;
  }
  if (failure.kind === "timeout") return now + TIMEOUT_FALLBACK_COOLDOWN_MS;
  if (failure.kind === "rate_limit") return now + RATE_LIMIT_ACCOUNT_COOLDOWN_MS;
  if (failure.kind === "network" || failure.kind === "server") return now + TRANSIENT_FALLBACK_COOLDOWN_MS;
  return now + (failure.kind === "billing" ? BILLING_FALLBACK_COOLDOWN_MS : AUTH_FALLBACK_COOLDOWN_MS);
}

/** One account + model that is skipped until `until` (epoch ms). */
export interface ModelUnavailability {
  readonly accountId: string;
  readonly model: string;
  readonly reason: ModelFallbackReason;
  /** Epoch ms when it was marked. */
  readonly since: number;
  /** Epoch ms when it may be tried again. */
  readonly until: number;
}

export interface ModelFallbackEndpoint {
  readonly profileId: string;
  readonly accountId: string;
  readonly model: string;
  /**
   * The provider service the account belongs to. Candidates of the same service and model are
   * one account pool: an account-level failure moves to the next of them first, a service-level
   * failure (network, 5xx, repeated timeouts) passes over all of them.
   */
  readonly serviceId?: string;
}

/** One switch to a fallback model; `phase: 'selection'` = the primary was already being skipped. */
export interface ModelFallbackEvent {
  /** A language purpose (`chat`, `summary`, `agent:<name>` …) or `ambient`, the interjection judge chain (ADR 0066). */
  readonly purpose: string;
  readonly from: ModelFallbackEndpoint;
  readonly to: ModelFallbackEndpoint;
  readonly reason: ModelFallbackReason;
  readonly phase: "selection" | "request";
  /** Epoch ms. */
  readonly at: number;
  /** When `from` may be tried again (epoch ms). */
  readonly fromUntil?: number;
  readonly notice: ModelFallbackNotice;
}

/**
 * In-memory skip state per account + model, with expiry, plus a short log of
 * recent switches. Not persisted: a restart tries every model again once.
 */
export class ModelAvailabilityRegistry {
  readonly #entries = new Map<string, ModelUnavailability>();
  readonly #recent: ModelFallbackEvent[] = [];
  readonly #operationFailures = new Map<string, Array<{ readonly operation: object; readonly at: number }>>();
  readonly #now: () => number;
  readonly #recentLimit: number;

  constructor(options: Readonly<{ now?: () => number; recentLimit?: number }> = {}) {
    this.#now = options.now ?? Date.now;
    this.#recentLimit = Math.max(1, options.recentLimit ?? 20);
  }

  now(): number {
    return this.#now();
  }

  markUnavailable(input: Readonly<{ accountId: string; model: string; reason: ModelFallbackReason; until: number }>): ModelUnavailability {
    const since = this.#now();
    const key = JSON.stringify([input.accountId, input.model]);
    const previous = this.#entries.get(key);
    const entry = Object.freeze({
      accountId: input.accountId,
      model: input.model,
      reason: input.reason,
      since,
      until: Math.max(input.until, previous && previous.until > since ? previous.until : 0),
    });
    this.#entries.set(key, entry);
    return entry;
  }

  /** The active skip of this account + model, if any. */
  unavailable(accountId: string, model: string): ModelUnavailability | undefined {
    const key = JSON.stringify([accountId, model]);
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (entry.until <= this.#now()) {
      this.#entries.delete(key);
      return undefined;
    }
    return entry;
  }

  /** Active skips, soonest reset first. */
  list(): readonly ModelUnavailability[] {
    const now = this.#now();
    for (const [key, entry] of this.#entries) if (entry.until <= now) this.#entries.delete(key);
    return Object.freeze([...this.#entries.values()].sort((a, b) => a.until - b.until));
  }

  /**
   * One operation hit the consecutive-timeout threshold on this account + model. Returns
   * true when {@link TIMEOUT_GLOBAL_OPERATIONS} distinct operations did so within
   * {@link TIMEOUT_GLOBAL_WINDOW_MS}: then the caller may skip the model globally.
   */
  noteOperationTimeouts(input: Readonly<{
    accountId: string;
    model: string;
    operation: object;
    /**
     * Which failure is counted; each is counted on its own. Default `timeout`; `transient` is an
     * operation that gave up on the model for network errors / 5xx (#1250 fallback-skips-network-and-5xx).
     */
    failure?: "timeout" | "transient";
  }>): boolean {
    const now = this.#now();
    const key = JSON.stringify([input.failure ?? "timeout", input.accountId, input.model]);
    const recent = (this.#operationFailures.get(key) ?? []).filter(entry => now - entry.at <= TIMEOUT_GLOBAL_WINDOW_MS);
    if (!recent.some(entry => entry.operation === input.operation)) recent.push({ operation: input.operation, at: now });
    this.#operationFailures.set(key, recent);
    if (recent.length < TIMEOUT_GLOBAL_OPERATIONS) return false;
    this.#operationFailures.delete(key);
    return true;
  }

  recordFallback(event: ModelFallbackEvent): void {
    this.#recent.push(event);
    if (this.#recent.length > this.#recentLimit) this.#recent.splice(0, this.#recent.length - this.#recentLimit);
  }

  /** Recent switches, newest first. */
  recentFallbacks(): readonly ModelFallbackEvent[] {
    return Object.freeze([...this.#recent].reverse());
  }

  clear(): void {
    this.#entries.clear();
    this.#operationFailures.clear();
    this.#recent.length = 0;
  }
}

/** Process-wide skip state shared by every purpose and generation. */
export const modelAvailability = new ModelAvailabilityRegistry();

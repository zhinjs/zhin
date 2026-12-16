/**
 * Sender / conversation avatar addresses (Console chat). Adapters report only public HTTP(S)
 * addresses the browser can load directly: never one that embeds credentials.
 */
import { TtlLookupCache } from './ttl-lookup-cache.js';

const MAX_AVATAR_URL_LENGTH = 2048;

/** The value as a public `http(s)` avatar address, or `undefined`. */
export function publicAvatarUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_AVATAR_URL_LENGTH || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username || url.password) return undefined;
  return url.href;
}

/** `{ avatar }` when the value is a public avatar address, else `{}` (for object spreads). */
export function avatarField(value: unknown): { avatar?: string } {
  const avatar = publicAvatarUrl(value);
  return avatar ? { avatar } : {};
}

/** Display facts of one platform user, as a profile lookup returned them. */
export interface SenderProfile {
  readonly name?: string;
  readonly avatar?: string;
}

export interface SenderProfileCacheOptions {
  /** Platform profile lookup (`users.info`, `getProfile`, …); `undefined` / a throw = unknown. */
  readonly lookup: (userId: string, signal: AbortSignal) => Promise<SenderProfile | undefined>;
  /** How long a found profile is reused. Default 1 hour. */
  readonly ttlMs?: number;
  /** How long a failed / empty lookup is not repeated. Default 5 minutes. */
  readonly failureTtlMs?: number;
  /** A lookup is abandoned after this long. Default 10 s. */
  readonly timeoutMs?: number;
  /** Most users kept. Default 2000. */
  readonly maxEntries?: number;
  readonly now?: () => number;
}

/**
 * Per-account cache of sender display names and avatars for platforms whose message events carry
 * only a user id (Slack, LINE, Feishu). `peek` never waits: it answers from the cache (a stale
 * profile until its refresh lands) and starts a background lookup for a missing / stale user, so
 * messages keep their order and latency; that user's later messages carry the profile. Concurrent misses share one lookup; failures are
 * remembered briefly.
 */
export class SenderProfileCache {
  readonly #options: SenderProfileCacheOptions;
  /**
   * `profile: null` = looked up, nothing usable. Entries live twice the refresh age so a stale
   * profile keeps serving while its refresh runs (stale-while-revalidate).
   */
  readonly #cache: TtlLookupCache<string, { readonly profile: SenderProfile | null; readonly refreshAt: number }>;
  readonly #pending = new Set<string>();
  /** Bumped by `clear()`: lookups started before it never write back. */
  #generation = 0;

  constructor(options: SenderProfileCacheOptions) {
    this.#options = options;
    this.#cache = new TtlLookupCache({
      ttlMs: this.#ttl() * 2,
      maxEntries: options.maxEntries ?? 2_000,
      ...(options.now ? { now: options.now } : {}),
    });
  }

  /** The user's cached profile (possibly stale); on a miss or a stale entry starts its lookup. */
  peek(userId: string): SenderProfile | undefined {
    if (!userId) return undefined;
    const entry = this.#cache.get(userId);
    if (!entry || entry.refreshAt <= this.#now()) this.#refresh(userId, entry?.profile ?? null);
    return entry?.profile ?? undefined;
  }

  /** Forget everything (account restarted with other credentials). */
  clear(): void {
    this.#generation += 1;
    this.#cache.clear();
  }

  #refresh(userId: string, previous: SenderProfile | null): void {
    if (this.#pending.has(userId) || this.#pending.size >= MAX_PENDING_LOOKUPS) return;
    this.#pending.add(userId);
    const generation = this.#generation;
    void this.#lookup(userId).then((profile) => {
      if (generation !== this.#generation) return;
      // A failed refresh keeps the profile it had; only a never-found user is remembered as empty.
      const kept = profile ?? previous;
      const age = profile ? this.#ttl() : (this.#options.failureTtlMs ?? 300_000);
      this.#cache.set(userId, { profile: kept, refreshAt: this.#now() + age }, kept ? this.#ttl() * 2 : age);
    }).finally(() => { this.#pending.delete(userId); });
  }

  async #lookup(userId: string): Promise<SenderProfile | null> {
    const signal = AbortSignal.timeout(this.#options.timeoutMs ?? 10_000);
    try {
      return normalizeSenderProfile(await this.#options.lookup(userId, signal)) ?? null;
    } catch {
      return null;
    }
  }

  #ttl(): number {
    return this.#options.ttlMs ?? 3_600_000;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}

/** Lookups in flight per account at most (a burst of new senders does not fan out unbounded). */
const MAX_PENDING_LOOKUPS = 16;

function normalizeSenderProfile(value: SenderProfile | undefined): SenderProfile | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim() : undefined;
  const avatar = publicAvatarUrl(value.avatar);
  if (!name && !avatar) return undefined;
  return Object.freeze({ ...(name ? { name } : {}), ...(avatar ? { avatar } : {}) });
}

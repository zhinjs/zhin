import { getLogger } from '@zhin.js/logger';

/**
 * Failure codes of a send that provably never reached the platform because the account was not
 * connected at that moment (still starting, reconnecting, or being replaced by a reload).
 */
const OFFLINE_CODES: ReadonlySet<string> = new Set([
  'endpoint_inactive', 'endpoint_disconnected', 'generation_not_admitted', 'not_online',
]);

/**
 * Whether a failed delivery can be sent again without risking a duplicate: it was confirmed as not
 * sent, and only because the account was offline. An `unknown` outcome, a platform rejection or a
 * permanent error (unsupported content, unknown account) is never retryable.
 *
 * Reads `EndpointDeliveryError` structurally; the kernel does not import the IM contract.
 * @public
 */
export function isOfflineDeliveryError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code, disposition } = error as Error & { code?: unknown; disposition?: unknown };
  return disposition === 'not_sent' && typeof code === 'string' && OFFLINE_CODES.has(code);
}

/** @public */
export interface DeliveryRetryOptions {
  /** Log prefix, normally the plugin name. */
  readonly name: string;
  /** How long one delivery may wait for its account. Default 30 minutes. */
  readonly windowMs?: number;
  /** Upper bound of waiting deliveries over all conversations. Default 200. */
  readonly maxPending?: number;
}

/** @public */
export interface RetryableDelivery {
  /** Deliveries with the same key (one conversation) keep their order. */
  readonly key: string;
  /** Sends once. Called again only after it failed with an offline error. */
  readonly send: () => Promise<unknown>;
  /** Absolute time (epoch ms) after which the message is worthless; shortens the queue's window. */
  readonly expiresAt?: number;
  /**
   * Asked before a waiting message is sent: false drops it, an error asks again later. Use it for whatever may have changed
   * meanwhile, such as a removed subscription or a switched-off conversation.
   */
  readonly isCurrent?: () => boolean | Promise<boolean>;
}

const DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 300_000] as const;
const DEFAULT_WINDOW_MS = 30 * 60_000;
const DEFAULT_MAX_PENDING = 200;

interface Lane {
  readonly items: (RetryableDelivery & { readonly expiresAt: number })[];
  attempt: number;
  timer?: ReturnType<typeof setTimeout>;
  lastError: unknown;
}

/**
 * Keeps proactive pushes (feeds, alerts, reports) that failed only because the account was offline
 * and sends them once it is back. In memory and bounded: a process restart or a plugin reload drops
 * what is waiting.
 *
 * ```ts
 * const retry = new DeliveryRetryQueue({ name: 'my-plugin' });
 * context.lifecycle.add(() => retry.stop());
 * await retry.deliver({ key: channelId, send: () => outbound.sendTarget!(target, text) });
 * ```
 * @public
 */
export class DeliveryRetryQueue {
  readonly #windowMs: number;
  readonly #maxPending: number;
  readonly #logger: ReturnType<typeof getLogger>;
  readonly #lanes = new Map<string, Lane>();
  #pending = 0;
  #stopped = false;

  constructor(options: DeliveryRetryOptions) {
    this.#windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.#maxPending = options.maxPending ?? DEFAULT_MAX_PENDING;
    this.#logger = getLogger(options.name);
  }

  /** Deliveries currently waiting for an account to come back. */
  get pending(): number { return this.#pending; }

  /**
   * Sends now, or keeps the delivery when the account is offline (`queued`). Any other failure, and
   * an offline failure with no room left, rejects exactly like `send` did.
   */
  async deliver(input: RetryableDelivery): Promise<'sent' | 'queued'> {
    const waiting = this.#lanes.get(input.key);
    // Earlier messages of this conversation still wait: overtaking them would reorder the chat.
    if (waiting) {
      this.#enqueue(input, waiting.lastError);
      return 'queued';
    }
    try {
      await input.send();
      return 'sent';
    } catch (error) {
      if (!isOfflineDeliveryError(error)) throw error;
      this.#enqueue(input, error);
      return 'queued';
    }
  }

  #enqueue(input: RetryableDelivery, error: unknown): void {
    if (this.#stopped || this.#pending >= this.#maxPending) throw error;
    let lane = this.#lanes.get(input.key);
    if (!lane) {
      lane = { items: [], attempt: 0, lastError: error };
      this.#lanes.set(input.key, lane);
      this.#logger.warn(`account offline, the push will be retried: ${messageOf(error)}`);
    }
    lane.items.push({ ...input, expiresAt: Math.min(Date.now() + this.#windowMs, input.expiresAt ?? Infinity) });
    this.#pending += 1;
    if (!lane.timer) this.#schedule(input.key, lane);
  }

  #schedule(key: string, lane: Lane): void {
    const remaining = Math.max(0, lane.items[0]!.expiresAt - Date.now());
    const delay = Math.min(DELAYS_MS[Math.min(lane.attempt, DELAYS_MS.length - 1)]!, remaining);
    lane.attempt += 1;
    lane.timer = setTimeout(() => { void this.#drain(key, lane); }, delay);
    lane.timer.unref?.();
  }

  async #drain(key: string, lane: Lane): Promise<void> {
    while (!this.#stopped) {
      const item = lane.items[0];
      if (!item) {
        this.#lanes.delete(key);
        return;
      }
      if (Date.now() >= item.expiresAt) {
        this.#logger.warn(`waiting push expired: ${messageOf(lane.lastError)}`);
      } else {
        let current: boolean;
        try {
          current = await item.isCurrent?.() ?? true;
        } catch (error) {
          // Nothing was sent and the answer is unknown (say, the database is down too): ask again later.
          if (this.#stopped) return;
          lane.lastError = error;
          this.#schedule(key, lane);
          return;
        }
        if (this.#stopped) return;
        if (!current) {
          this.#logger.info('waiting push dropped: no longer wanted');
        } else {
          try {
            await item.send();
            lane.attempt = 0;
            this.#logger.info('account is back, delivered a waiting push');
          } catch (error) {
            if (this.#stopped) return;
            lane.lastError = error;
            if (isOfflineDeliveryError(error) && Date.now() < item.expiresAt) {
              this.#schedule(key, lane);
              return;
            }
            this.#logger.warn(`waiting push dropped: ${messageOf(error)}`);
          }
        }
      }
      // A stop during the send already emptied the lane.
      if (this.#stopped) return;
      lane.items.shift();
      this.#pending -= 1;
    }
  }

  /** Drops everything still waiting. Call it when the plugin is disposed. */
  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    if (this.#pending > 0) this.#logger.warn(`plugin stopped, ${this.#pending} waiting push(es) dropped`);
    for (const lane of this.#lanes.values()) clearTimeout(lane.timer);
    this.#lanes.clear();
    this.#pending = 0;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

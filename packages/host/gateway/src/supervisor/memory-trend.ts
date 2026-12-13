/**
 * Memory trend of the supervised instance (#1250): the samples the instance sends over the control
 * channel (`memory`, every 30 s), a bounded history for the Console and the CLI, and the
 * `gateway.memoryAlert` threshold. The gateway only warns; it never restarts the instance for it.
 */
import type { InstanceMemoryPayload } from '@zhin.js/host-http/bridge';

/** One sample as the gateway keeps it; `at` is the gateway's receive time. */
export interface InstanceMemorySample {
  readonly rss: number;
  readonly heapUsed: number;
  readonly heapTotal: number;
  readonly external: number;
  readonly arrayBuffers: number;
  readonly at: number;
}

/** RSS stayed above the threshold for {@link InstanceMemoryTrendOptions.sustainSamples} samples. */
export interface InstanceMemoryAlert {
  readonly thresholdBytes: number;
  /** RSS of the latest sample while the alert is active (in status; a `memory-alert` event carries the value at raise time). */
  readonly rss: number;
  /** Gateway time of the first sample of the run above the threshold. */
  readonly since: number;
}

export interface InstanceMemoryStatus {
  readonly latest: InstanceMemorySample;
  /** Highest RSS among the samples of the current instance process (spikes between samples are not seen). */
  readonly peakRss: number;
  /** RSS of the latest sample minus the oldest retained one (bytes; negative when it shrank). */
  readonly rssGrowth: number;
  /** Time between the oldest retained sample and the latest. */
  readonly windowMs: number;
  /** Retained history, oldest first (RSS and heap used only). */
  readonly samples: readonly Readonly<{ at: number; rss: number; heapUsed: number }>[];
  readonly alertThresholdBytes?: number;
  readonly alert?: InstanceMemoryAlert;
}

export interface InstanceMemoryTrendOptions {
  /** Samples kept; default 120 (one hour at the instance's 30 s interval). */
  readonly capacity?: number;
  /** Consecutive samples above the threshold before the alert is raised; default 3. */
  readonly sustainSamples?: number;
}

export type InstanceMemoryTrendChange =
  | Readonly<{ kind: 'raised'; alert: InstanceMemoryAlert }>
  | Readonly<{ kind: 'cleared'; alert: InstanceMemoryAlert; rss: number }>;

/** The alert clears once RSS falls below this share of the threshold, so it does not flap. */
const CLEAR_RATIO = 0.9;

export class InstanceMemoryTrend {
  readonly #capacity: number;
  readonly #sustain: number;
  #samples: InstanceMemorySample[] = [];
  #peakRss = 0;
  #thresholdBytes: number | undefined;
  #overSince: number | undefined;
  #overCount = 0;
  #alert: InstanceMemoryAlert | undefined;

  constructor(options: InstanceMemoryTrendOptions = {}) {
    this.#capacity = Math.max(2, Math.floor(options.capacity ?? 120));
    this.#sustain = Math.max(1, Math.floor(options.sustainSamples ?? 3));
  }

  get thresholdBytes(): number | undefined { return this.#thresholdBytes; }

  /** `gateway.memoryAlert` in bytes; undefined turns the alert off (an active alert is dropped). */
  setThreshold(bytes: number | undefined): InstanceMemoryTrendChange | undefined {
    const next = bytes !== undefined && Number.isFinite(bytes) && bytes > 0 ? bytes : undefined;
    if (next === this.#thresholdBytes) return undefined;
    this.#thresholdBytes = next;
    this.#overSince = undefined;
    this.#overCount = 0;
    const active = this.#alert;
    if (!active) return undefined;
    if (next !== undefined && (this.#samples.at(-1)?.rss ?? 0) >= next * CLEAR_RATIO) {
      // Not below the new limit's clear level (same rule as record()): keep the alert, with the limit now in force.
      this.#alert = Object.freeze({ ...active, thresholdBytes: next });
      return undefined;
    }
    this.#alert = undefined;
    return { kind: 'cleared', alert: active, rss: this.#samples.at(-1)?.rss ?? active.rss };
  }

  /** Records one sample; returns the alert change it caused, if any. */
  record(payload: InstanceMemoryPayload, receivedAt: number): InstanceMemoryTrendChange | undefined {
    const sample: InstanceMemorySample = Object.freeze({
      rss: payload.rss, heapUsed: payload.heapUsed, heapTotal: payload.heapTotal,
      external: payload.external, arrayBuffers: payload.arrayBuffers, at: receivedAt,
    });
    this.#samples.push(sample);
    if (this.#samples.length > this.#capacity) this.#samples.splice(0, this.#samples.length - this.#capacity);
    this.#peakRss = Math.max(this.#peakRss, sample.rss);

    const threshold = this.#thresholdBytes;
    if (threshold === undefined) return undefined;
    if (sample.rss > threshold) {
      this.#overSince ??= receivedAt;
      this.#overCount += 1;
      if (this.#alert) {
        this.#alert = Object.freeze({ ...this.#alert, rss: sample.rss });
        return undefined;
      }
      if (this.#overCount < this.#sustain) return undefined;
      this.#alert = Object.freeze({ thresholdBytes: threshold, rss: sample.rss, since: this.#overSince });
      return { kind: 'raised', alert: this.#alert };
    }
    this.#overSince = undefined;
    this.#overCount = 0;
    const active = this.#alert;
    if (!active) return undefined;
    if (sample.rss >= threshold * CLEAR_RATIO) {
      this.#alert = Object.freeze({ ...active, rss: sample.rss }); // still active: show the current RSS
      return undefined;
    }
    this.#alert = undefined;
    return { kind: 'cleared', alert: active, rss: sample.rss };
  }

  /**
   * The instance process exited or is being replaced: start an empty history (the threshold stays).
   * Returns the active alert as cleared, so it is not left open in the log.
   */
  reset(): InstanceMemoryTrendChange | undefined {
    const active = this.#alert;
    const lastRss = this.#samples.at(-1)?.rss;
    this.#samples = [];
    this.#peakRss = 0;
    this.#overSince = undefined;
    this.#overCount = 0;
    this.#alert = undefined;
    return active ? { kind: 'cleared', alert: active, rss: lastRss ?? active.rss } : undefined;
  }

  status(): InstanceMemoryStatus | undefined {
    const latest = this.#samples.at(-1);
    const oldest = this.#samples[0];
    if (!latest || !oldest) return undefined;
    return Object.freeze({
      latest,
      peakRss: this.#peakRss,
      rssGrowth: latest.rss - oldest.rss,
      windowMs: latest.at - oldest.at,
      samples: Object.freeze(this.#samples.map(({ at, rss, heapUsed }) => Object.freeze({ at, rss, heapUsed }))),
      ...(this.#thresholdBytes !== undefined ? { alertThresholdBytes: this.#thresholdBytes } : {}),
      ...(this.#alert ? { alert: this.#alert } : {}),
    });
  }
}

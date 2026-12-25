import type { PluginStateStore } from 'zhin.js';
import { assertReminderTimezone } from './config.js';

const TIMEZONE_STATE_KEY = 'timezone/v1';

/** Where the timezone comes from: the plugin configuration, the Console reminder page, or nowhere (UTC). */
export type ReminderTimezoneSource = 'config' | 'saved' | 'default';

/**
 * The instance's timezone. Nobody's timezone is guessed on the server: until an operator picks one it
 * is UTC and says so, and the Console page offers the browser's timezone for confirmation.
 */
export class ReminderTimezone {
  readonly #configured: string | undefined;
  readonly #state: PluginStateStore | undefined;
  #saved: string | undefined;
  #loaded: boolean;

  constructor(configured: string | undefined, state?: PluginStateStore) {
    if (configured) assertReminderTimezone(configured);
    this.#configured = configured || undefined;
    this.#state = state;
    this.#loaded = !state || !!this.#configured;
  }

  /** Reads the saved choice once. State is unavailable during `setup`, so every operation awaits this first. */
  async ready(): Promise<void> {
    if (this.#loaded) return;
    const stored = await this.#state!.get<{ readonly timezone?: unknown }>(TIMEZONE_STATE_KEY);
    if (this.#loaded) return;
    this.#saved = typeof stored?.timezone === 'string' && isReminderTimezone(stored.timezone) ? stored.timezone : undefined;
    this.#loaded = true;
  }

  get value(): string { return this.#configured ?? this.#saved ?? 'UTC'; }
  get source(): ReminderTimezoneSource { return this.#configured ? 'config' : this.#saved ? 'saved' : 'default'; }

  /** Saves the operator's choice; the caller has validated it and checked that the configuration sets none. */
  async save(timezone: string): Promise<void> {
    if (!this.#state) throw new Error('Reminder timezone has no state store');
    assertReminderTimezone(timezone);
    await this.#state.set(TIMEZONE_STATE_KEY, { timezone });
    this.#saved = timezone;
    this.#loaded = true;
  }
}

export function isReminderTimezone(timezone: string): boolean {
  try { assertReminderTimezone(timezone); return true; }
  catch { return false; }
}

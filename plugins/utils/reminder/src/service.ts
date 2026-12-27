import { resolveLocale, type Locale } from 'zhin.js/i18n';
import { reminderMessages as t } from './i18n.js';
import { randomUUID } from 'node:crypto';
import { createDeliveryTarget, formatDateTime, isOfflineDeliveryError, type DeliveryTarget, type OutboundHost, type PluginStateStore } from 'zhin.js';
import { EndpointDeliveryError } from '@zhin.js/im';
import type { ReminderConfig } from './config.js';
import { reminderNotification, type ReminderMention } from './literal.js';
import { ReminderTimezone, isReminderTimezone, type ReminderTimezoneSource } from './timezone.js';
import { OfflineRetrySchedule } from './offline-retry.js';
import { AdministratorReminderTasks } from './admin-tasks.js';
import { MAX_DELAY_SECONDS, nextPeriodicTime } from './timing.js';
import { formatReminderLocalTime } from './natural-time.js';
export { MAX_DELAY_SECONDS, parseReminderInstant } from './timing.js';

export const REMINDER_STATE_KEY = 'reminders/v1';
export class ReminderInputError extends Error {}

type ReminderDetailKey = 'userCancelled' | 'skipped' | 'unknown' | 'unconfirmed' | 'delivered' | 'deliveryFailed' | 'checkUnconfirmed' | 'featureDisabled' | 'offline';
const detailKeys: readonly ReminderDetailKey[] = ['userCancelled', 'skipped', 'unknown', 'unconfirmed', 'delivered', 'deliveryFailed', 'checkUnconfirmed', 'featureDisabled', 'offline'];
function taskDetail(locale: Locale | undefined, detailKey: ReminderDetailKey, failureCode?: string) {
  return { detailKey, detail: t(locale)(detailKey, { code: failureCode ?? '' }), failureCode: failureCode ?? null };
}

type TaskStatus = 'pending' | 'unknown' | 'delivered' | 'failed' | 'cancelled';
export type ReminderActor = { readonly senderId: string; readonly senderName?: string; readonly target: DeliveryTarget; readonly locale?: Locale };
export type ReminderTask = {
  readonly id: string; readonly senderId: string; readonly target: DeliveryTarget;
  /** Shown in the @ where the platform does not look the name up itself. */
  readonly senderName?: string;
  readonly locale?: Locale; readonly text: string; readonly createdAt: number; readonly nextRunAt: number;
  readonly intervalMs: number | null; readonly status: TaskStatus;
  readonly claimId: string | null; readonly lastRunAt: number | null; readonly detail: string; readonly detailKey?: ReminderDetailKey; readonly failureCode?: string | null;
};
export type ReminderBook = { readonly version: 1; readonly tasks: readonly ReminderTask[] };
export type ReminderConsoleItem = {
  readonly id: string;
  readonly text: string;
  readonly nextFireAt: string;
  readonly intervalMs: number | null;
  readonly status: 'pending' | 'unknown' | 'completed' | 'failed' | 'cancelled';
  readonly conversation: DeliveryTarget;
  readonly detail?: string;
  /** `nextFireAt` as wall-clock `YYYY-MM-DD HH:mm` in the configured timezone (edit form value). */
  readonly when: string;
  /** Repeat choice of the Console form: `none` / `hourly` / `daily` / `weekly`, or `custom` (set in chat). */
  readonly repeat: string;
};
export type ReminderConsoleSnapshot = {
  readonly timezone: string;
  /** `default`: nobody has set a timezone yet, so wall-clock times are read as UTC. */
  readonly timezoneSource: ReminderTimezoneSource;
  readonly maxPerUser: number;
  readonly activeCount: number;
  readonly totalCount: number;
  readonly completedCount: number;
  /** Reminders whose delivery failed or is unconfirmed. */
  readonly attentionCount: number;
  /** Earliest pending fire time (ISO), or empty. */
  readonly nextFireAt: string;
  readonly reminders: readonly ReminderConsoleItem[];
};

/**
 * Whether the plugin is enabled for one target conversation (ADR 0050 / 0055). Reminders are
 * not messages, so the dispatch gate does not see them; the worker asks before every delivery.
 */
export type ReminderDeliveryGate = (target: DeliveryTarget) => boolean;
const alwaysEnabled: ReminderDeliveryGate = () => true;

function repeatChoice(intervalMs: number | null): string {
  if (intervalMs === null) return 'none';
  return ({ 3_600_000: 'hourly', 86_400_000: 'daily', 604_800_000: 'weekly' } as Record<number, string>)[intervalMs] ?? 'custom';
}

const statusKeys = { pending: 'pending', unknown: 'unknownStatus', delivered: 'deliveredStatus', failed: 'failedStatus', cancelled: 'cancelledStatus' } as const satisfies Record<TaskStatus, string>;

/** Generation-owned worker; saved state contains plain identities, never live objects. */
export class ReminderService {
  readonly administratorTasks: AdministratorReminderTasks;
  readonly #state: PluginStateStore;
  readonly #outbound: OutboundHost;
  readonly #config: ReminderConfig;
  readonly #timezone: ReminderTimezone;
  readonly #enabledFor: ReminderDeliveryGate;
  readonly #offline = new OfflineRetrySchedule();
  #working = false;
  #stopped = false;
  #administratorFirst = false;

  constructor(state: PluginStateStore, outbound: OutboundHost, config: ReminderConfig, projectLocale: Locale = 'zh-CN',
    enabledFor: ReminderDeliveryGate = alwaysEnabled, timezone = new ReminderTimezone(config.timezone)) {
    this.#timezone = timezone;
    this.#state = state;
    this.#outbound = outbound;
    this.#config = config;
    this.#enabledFor = enabledFor;
    this.administratorTasks = new AdministratorReminderTasks(state, outbound, config, projectLocale, enabledFor, timezone);
  }

  /** Timezone the Console reads and shows wall-clock times in. */
  get timezone(): string { return this.#timezone.value; }
  get timezoneSource(): ReminderTimezoneSource { return this.#timezone.source; }

  /** Awaited before anything that reads or shows a wall-clock time. */
  async ready(): Promise<void> { await this.#timezone.ready(); }

  /** Saves the timezone picked on the Console page. Reminders keep their instants; only wall-clock reading and display change. */
  async setTimezone(timezone: string, locale?: Locale): Promise<void> {
    this.#assertLive(locale);
    await this.ready();
    if (this.#timezone.source === 'config') throw new ReminderInputError(t(locale)('timezoneInConfig', { timezone: this.timezone }));
    if (!isReminderTimezone(timezone)) throw new ReminderInputError(t(locale)('timeZone'));
    await this.#timezone.save(timezone);
  }

  stop(): void { this.#stopped = true; this.administratorTasks.stop(); }

  async add(actor: ReminderActor, text: string, at: number, intervalMs: number | null): Promise<ReminderTask> {
    this.#assertLive(actor.locale);
    assertActor(actor);
    await this.ready();
    const now = Date.now();
    const locale = resolveLocale(actor.locale);
    if (!text.trim() || text.length > 500) throw new ReminderInputError(t(locale)('contentInvalid'));
    if (!Number.isSafeInteger(at) || at <= now || at - now > MAX_DELAY_SECONDS * 1000) throw new ReminderInputError(t(locale)('futureRequired'));
    if (intervalMs !== null && (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > MAX_DELAY_SECONDS * 1000)) throw new ReminderInputError(t(locale)('intervalInvalid'));
    const task: ReminderTask = { id: randomUUID(), senderId: actor.senderId, ...(actor.senderName ? { senderName: actor.senderName.slice(0, 64) } : {}), target: createDeliveryTarget({ conversation: actor.target }),
      locale, text, createdAt: now, nextRunAt: at, intervalMs, status: 'pending', claimId: null, lastRunAt: null, detail: '' };
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      const book = readBook(current, locale);
      // Completed history is disposable; unconfirmed tasks require an explicit
      // user decision and continue to count against the storage quota.
      const active = book.tasks.filter(item => item.status === 'pending' || item.status === 'unknown');
      if (active.length >= this.#config.maxTasks) throw new ReminderInputError(t(locale)('instanceLimit'));
      if (active.filter(item => sameActor(item, actor)).length >= this.#config.maxTasksPerSender) throw new ReminderInputError(t(locale)('actorLimit'));
      const historyLimit = Math.max(0, this.#config.maxTasks - active.length - 1);
      const history = historyLimit > 0 ? book.tasks.filter(item => item.status !== 'pending' && item.status !== 'unknown').slice(-historyLimit) : [];
      return boundedBook([...active, ...history, task], locale);
    });
    return task;
  }

  async list(actor: ReminderActor): Promise<readonly ReminderTask[]> {
    this.#assertLive(actor.locale);
    assertActor(actor);
    await this.ready();
    return readBook(await this.#state.get<ReminderBook>(REMINDER_STATE_KEY), actor.locale).tasks.filter(item => sameActor(item, actor));
  }

  async cancel(actor: ReminderActor, id: string): Promise<boolean> {
    this.#assertLive(actor.locale);
    assertActor(actor);
    await this.ready();
    let cancelled = false;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      cancelled = false;
      return {
        version: 1,
        tasks: readBook(current, actor.locale).tasks.map(task => {
          if (task.id === id && sameActor(task, actor) && (task.status === 'pending' || task.status === 'unknown')) {
            cancelled = true;
            return { ...task, status: 'cancelled' as const, ...taskDetail(task.locale, 'userCancelled') };
          }
          return task;
        }),
      };
    });
    return cancelled;
  }

  /** Postpones a pending reminder owned by `actor` by `delayMs` milliseconds. */
  async snooze(actor: ReminderActor, id: string, delayMs: number): Promise<ReminderTask | null> {
    this.#assertLive(actor.locale);
    assertActor(actor);
    await this.ready();
    const now = Date.now();
    const locale = resolveLocale(actor.locale);
    if (!Number.isSafeInteger(delayMs) || delayMs < 1000 || delayMs > MAX_DELAY_SECONDS * 1000) {
      throw new ReminderInputError(t(locale)('futureRequired'));
    }
    let updated: ReminderTask | null = null;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => ({
      version: 1,
      tasks: readBook(current, locale).tasks.map(task => {
        if (task.id !== id || !sameActor(task, actor) || task.status !== 'pending') return task;
        const nextRunAt = Math.max(task.nextRunAt, now) + delayMs;
        if (!Number.isSafeInteger(nextRunAt) || nextRunAt - now > MAX_DELAY_SECONDS * 1000) {
          throw new ReminderInputError(t(locale)('futureRequired'));
        }
        const { detailKey: _detailKey, failureCode: _failureCode, ...rest } = task;
        updated = { ...rest, detail: '', nextRunAt };
        return updated;
      }),
    }));
    return updated;
  }

  async tick(): Promise<void> {
    if (this.#working || this.#stopped) return;
    this.#working = true;
    try {
      for (let count = 0; count < this.#config.batchSize && !this.#stopped; count++) {
        const now = Date.now();
        const claimId = randomUUID();
        const administratorFirst = this.#administratorFirst;
        // Persist priority across ticks too: batchSize=1 must not starve either pool.
        this.#administratorFirst = !this.#administratorFirst;
        if (administratorFirst) {
          const administratorTask = await this.administratorTasks.claim(now, claimId);
          if (this.#stopped) break;
          if (administratorTask) { await this.administratorTasks.deliver(administratorTask); continue; }
        }
        const book = await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
          let claimed = false;
          return { version: 1, tasks: readBook(current).tasks.map(task => {
            if (task.status !== 'pending' || task.nextRunAt > now) return task;
            if (task.intervalMs !== null && now - task.nextRunAt > this.#config.missedGraceSeconds * 1000) {
              return { ...task, nextRunAt: nextPeriodicTime(task.nextRunAt, task.intervalMs, now), ...taskDetail(task.locale, 'skipped') };
            }
            if (claimed || !this.#offline.due(task, now)) return task;
            claimed = true;
            // Persist the conservative disposition before touching the external
            // platform. A crash here cannot cause an automatic duplicate send.
            return { ...task, status: 'unknown', claimId, lastRunAt: now, ...taskDetail(task.locale, 'unknown') };
          }) };
        });
        const task = book?.tasks.find(item => item.claimId === claimId);
        if (this.#stopped) break;
        if (!task) {
          if (administratorFirst) break;
          const administratorTask = await this.administratorTasks.claim(now, claimId);
          if (!administratorTask || this.#stopped) break;
          await this.administratorTasks.deliver(administratorTask);
          continue;
        }
        let status: TaskStatus = 'unknown';
        let retryLater = false;
        let detail = taskDetail(task.locale, 'unconfirmed');
        if (!this.#enabledFor(task.target)) {
          // Switched off for this account / conversation: nothing is sent. One-shot tasks end,
          // recurring ones skip this run and keep their schedule for when the switch is back on.
          status = task.intervalMs === null ? 'failed' : 'pending'; detail = taskDetail(task.locale, 'featureDisabled');
        } else try {
          const id = await this.#outbound.sendTarget!(task.target, reminderNotification(t(resolveLocale(task.locale))('notification', { text: task.text }), mentionedCreator(task)), { locale: resolveLocale(task.locale) });
          if (id) { status = task.intervalMs === null ? 'delivered' : 'pending'; detail = taskDetail(task.locale, 'delivered'); }
          this.#offline.clear(task.id);
        } catch (error) {
          if (isOfflineDeliveryError(error) && this.#offline.postpone(task, Date.now())) {
            // Nothing reached the platform and the account is only offline (starting, reconnecting):
            // keep the task and its fire time. A recurring one is skipped once `missedGraceSeconds` passed.
            status = 'pending'; retryLater = true; detail = taskDetail(task.locale, 'offline');
          } else if (error instanceof EndpointDeliveryError && error.disposition !== 'unknown') {
            status = 'failed'; detail = taskDetail(task.locale, 'deliveryFailed', error.code);
          } else detail = taskDetail(task.locale, 'checkUnconfirmed');
        }
        await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => ({ version: 1,
          tasks: readBook(current).tasks.map(item => item.id === task.id && item.claimId === claimId && item.status === 'unknown'
            ? { ...item, status, ...detail, ...(status === 'pending' && !retryLater && task.intervalMs !== null
              ? { nextRunAt: nextPeriodicTime(task.nextRunAt, task.intervalMs, Date.now()) } : {}) } : item),
        }));
      }
    } finally { this.#working = false; }
  }

  /** What a chat shows: when, what, and only the state worth knowing. IDs stay with the Agent tools ({@link describe}). */
  summary(task: ReminderTask, locale: Locale = resolveLocale(task.locale)): string {
    const clock = `${formatReminderLocalTime(task.nextRunAt, this.timezone)} (${this.timezone})`;
    // While nobody has set a timezone the clock is UTC, which few members read: say how long is left as well.
    const time = this.timezoneSource === 'default' && task.status === 'pending' && task.nextRunAt > Date.now()
      ? t(locale)('timeLeft', { left: durationText(task.nextRunAt - Date.now(), locale), time: clock }) : clock;
    const repeat = task.intervalMs === null ? '' : ` | ${t(locale)('every', { seconds: task.intervalMs / 1000 })}`;
    const state = task.status === 'pending' ? '' : ` | ${t(locale)(statusKeys[task.status])}`;
    const detail = task.detailKey ? t(locale)(task.detailKey, { code: task.failureCode ?? '' }) : task.detail;
    return `${time}${repeat}${state}\n${task.text}${detail ? `\n${detail}` : ''}`;
  }

  /** The full record with its ID, for the Agent tools. */
  describe(task: ReminderTask, locale: Locale = resolveLocale(task.locale)): string {
    // #1250: `YYYY-MM-DD HH:mm:ss` in the configured zone, as the creation preview shows it.
    const date = formatDateTime(task.nextRunAt, locale, { timeZone: this.timezone });
    const state = t(locale)(statusKeys[task.status]);
    const detail = task.detailKey ? t(locale)(task.detailKey, { code: task.failureCode ?? '' }) : task.detail;
    return `${task.id} | ${state} | ${date} (${this.timezone})${task.intervalMs === null ? '' : ` | ${t(locale)('every', { seconds: task.intervalMs / 1000 })}`}`
      + `\n${task.text}${detail ? `\n${detail}` : ''}`;
  }

  async getConsoleSnapshot(): Promise<ReminderConsoleSnapshot> {
    this.#assertLive();
    await this.ready();
    const book = readBook(await this.#state.get<ReminderBook>(REMINDER_STATE_KEY));
    const isActiveStatus = (status: TaskStatus) => status === 'pending' || status === 'unknown';
    const sorted = [...book.tasks].sort((a, b) => {
      const aActive = isActiveStatus(a.status);
      const bActive = isActiveStatus(b.status);
      if (aActive !== bActive) return aActive ? -1 : 1;
      if (aActive) return a.nextRunAt - b.nextRunAt;
      return (b.lastRunAt ?? b.createdAt) - (a.lastRunAt ?? a.createdAt);
    });
    const reminders: ReminderConsoleItem[] = sorted.map(task => {
      const detail = task.detailKey
        ? t(resolveLocale(task.locale))(task.detailKey, { code: task.failureCode ?? '' })
        : task.detail;
      return {
        id: task.id,
        text: task.text,
        nextFireAt: new Date(task.nextRunAt).toISOString(),
        intervalMs: task.intervalMs,
        status: task.status === 'delivered' ? 'completed' : task.status,
        conversation: task.target,
        ...(detail ? { detail } : {}),
        when: formatReminderLocalTime(task.nextRunAt, this.timezone),
        repeat: repeatChoice(task.intervalMs),
      };
    });
    const activeCount = sorted.filter(item => isActiveStatus(item.status)).length;
    const nextPending = sorted.find(item => item.status === 'pending');
    return {
      timezone: this.timezone,
      timezoneSource: this.timezoneSource,
      maxPerUser: this.#config.maxTasksPerSender,
      activeCount,
      totalCount: reminders.length,
      completedCount: reminders.length - activeCount,
      attentionCount: sorted.filter(item => item.status === 'unknown' || item.status === 'failed').length,
      nextFireAt: nextPending ? new Date(nextPending.nextRunAt).toISOString() : '',
      reminders,
    };
  }

  async cancelById(id: string): Promise<boolean> {
    this.#assertLive();
    let cancelled = false;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      if (!current || !Array.isArray(current.tasks)) return current;
      const tasks = current.tasks.map(task => {
        if (task.id === id && (task.status === 'pending' || task.status === 'unknown')) {
          cancelled = true;
          return { ...task, status: 'cancelled' as const, ...taskDetail(task.locale, 'userCancelled') };
        }
        return task;
      });
      return { version: 1, tasks };
    });
    return cancelled;
  }

  /**
   * Console edit of a pending reminder: text, next fire time and repeat interval. Returns false when
   * the reminder no longer exists or is not pending (already fired, cancelled or unconfirmed);
   * `at` / `intervalMs: undefined` keep the current time / repeat.
   */
  async updateById(id: string, patch: Readonly<{ text: string; at: number | undefined; intervalMs: number | null | undefined }>, locale?: Locale): Promise<boolean> {
    this.#assertLive(locale);
    const now = Date.now();
    if (!patch.text.trim() || patch.text.length > 500) throw new ReminderInputError(t(locale)('contentInvalid'));
    if (patch.at !== undefined && (!Number.isSafeInteger(patch.at) || patch.at <= now || patch.at - now > MAX_DELAY_SECONDS * 1000)) throw new ReminderInputError(t(locale)('futureRequired'));
    if (patch.intervalMs !== null && patch.intervalMs !== undefined && (!Number.isSafeInteger(patch.intervalMs) || patch.intervalMs < 60_000 || patch.intervalMs > MAX_DELAY_SECONDS * 1000)) throw new ReminderInputError(t(locale)('intervalInvalid'));
    let updated = false;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      if (!current || !Array.isArray(current.tasks)) return current;
      const tasks = current.tasks.map(task => {
        if (task.id !== id || task.status !== 'pending') return task;
        updated = true;
        // `intervalMs: undefined` keeps the current repeat (a custom interval the form cannot show).
        // A new time or text replaces the story of the old run (skipped, feature disabled, …).
        const { detailKey: _detailKey, failureCode: _failureCode, ...rest } = task;
        return { ...rest, detail: '', text: patch.text, nextRunAt: patch.at ?? task.nextRunAt,
          intervalMs: patch.intervalMs === undefined ? task.intervalMs : patch.intervalMs };
      });
      return { version: 1, tasks };
    });
    return updated;
  }

  async deleteById(id: string): Promise<boolean> {
    this.#assertLive();
    let removed = false;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      if (!current || !Array.isArray(current.tasks)) return current;
      const next = current.tasks.filter(task => {
        if (task.id === id) {
          removed = true;
          return false;
        }
        return true;
      });
      return { version: 1, tasks: next };
    });
    return removed;
  }

  async clearCompleted(): Promise<number> {
    this.#assertLive();
    let cleared = 0;
    await this.#state.update<ReminderBook>(REMINDER_STATE_KEY, current => {
      if (!current || !Array.isArray(current.tasks)) return current;
      const next = current.tasks.filter(task => {
        const isCompleted =
          task.status === 'delivered' ||
          task.status === 'cancelled' ||
          task.status === 'failed';
        if (isCompleted) {
          cleared += 1;
          return false;
        }
        return true;
      });
      return { version: 1, tasks: next };
    });
    return cleared;
  }

  #assertLive(locale?: Locale): void { if (this.#stopped) throw new Error(t(locale)('serviceStopped')); }
}

/** The two largest units, e.g. `1 天 2 小时`, `10 分钟`, `3 秒`. */
function durationText(ms: number, locale: Locale): string {
  let seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds >= 60) seconds = Math.round(seconds / 60) * 60;
  const units = [['days', 86_400], ['hours', 3600], ['minutes', 60], ['seconds', 1]] as const;
  const parts: string[] = [];
  for (const [unit, size] of units) {
    const count = Math.floor(seconds / size);
    seconds -= count * size;
    if (count > 0) parts.push(t(locale)(unit, { count }));
    else if (parts.length > 0) break;
  }
  return parts.slice(0, 2).join(' ');
}

/**
 * Who to @: the creator, when the reminder goes to a shared conversation. A reminder made on the Console
 * page carries the conversation itself as its sender, so there is nobody to @.
 */
function mentionedCreator(task: ReminderTask): ReminderMention | undefined {
  return task.target.kind !== 'private' && task.senderId !== task.target.id
    ? { target: task.senderId, ...(task.senderName ? { name: task.senderName } : {}) } : undefined;
}

function sameActor(task: ReminderTask, actor: ReminderActor): boolean {
  return task.senderId === actor.senderId && JSON.stringify(task.target) === JSON.stringify(createDeliveryTarget({ conversation: actor.target }));
}
function readBook(value: ReminderBook | undefined, locale?: Locale): ReminderBook {
  if (value === undefined) return { version: 1, tasks: [] };
  try {
    if (value.version !== 1 || !Array.isArray(value.tasks) || value.tasks.length > 32) throw new Error('Invalid book');
    for (const task of value.tasks) {
      if (!task || typeof task.id !== 'string' || !task.id || typeof task.senderId !== 'string' || !task.senderId
        || (task.senderName !== undefined && typeof task.senderName !== 'string')
        || typeof task.text !== 'string' || !task.text.trim() || task.text.length > 500
        || !Number.isSafeInteger(task.createdAt) || !Number.isSafeInteger(task.nextRunAt)
        || (task.intervalMs !== null && (!Number.isSafeInteger(task.intervalMs) || task.intervalMs < 60_000 || task.intervalMs > MAX_DELAY_SECONDS * 1000))
        || (task.locale !== undefined && task.locale !== 'zh-CN' && task.locale !== 'en')
        || (task.detailKey !== undefined && !detailKeys.includes(task.detailKey))
        || (task.failureCode != null && typeof task.failureCode !== 'string')
        || !['pending', 'unknown', 'delivered', 'failed', 'cancelled'].includes(task.status)
        || (task.claimId !== null && typeof task.claimId !== 'string')
        || (task.lastRunAt !== null && !Number.isSafeInteger(task.lastRunAt)) || typeof task.detail !== 'string') throw new Error('Invalid task');
      createDeliveryTarget({ conversation: task.target });
    }
    return boundedBook(value.tasks);
  } catch { throw new Error(t(locale)('invalidState')); }
}
function boundedBook(tasks: readonly ReminderTask[], locale?: Locale): ReminderBook {
  const book: ReminderBook = { version: 1, tasks };
  if (new TextEncoder().encode(JSON.stringify(book)).byteLength > 60 * 1024) throw new ReminderInputError(t(locale)('storageLimit'));
  return book;
}

function assertActor(actor: ReminderActor): void {
  if (!actor.senderId) throw new ReminderInputError(t(actor.locale)('toolSender'));
  createDeliveryTarget({ conversation: actor.target });
}

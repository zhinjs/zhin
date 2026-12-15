import { createHash } from 'node:crypto';
import type { DeliveryTarget } from 'zhin.js';
import { EVENT_KIND_LABELS, EVENT_LEVELS, type EventLevel, type HelloInfo, type HubEvent } from './protocol.js';

/** The subset of the plugin's persistent state store the hub uses (atomic, JSON values). */
export interface HubState {
  get<T>(key: string): Promise<T | undefined>;
  update<T>(key: string, updater: (current: T | undefined) => T | undefined, options?: { ttlMs?: number }): Promise<T | undefined>;
}

export interface Subscription {
  readonly target: DeliveryTarget;
  readonly levels: readonly EventLevel[];
  readonly createdBy: string;
  readonly createdAt: number;
}

export interface StoredEvent extends HubEvent {
  readonly receivedAt: number;
  /** Set once subscribers were notified; a resent event that was stored but not yet notified is notified then. */
  readonly notified: boolean;
}

interface RecentEntry { readonly key: string; readonly receivedAt: number }

/**
 * Each event lives under its own key (a state value is capped at 64 KiB), kept for dedupe while
 * PostDeck may still resend it (its outbox keeps 7 days). A small index of keys lists recent ones.
 */
export const EVENT_KEY_PREFIX = 'content-hub/event/';
export const RECENT_KEY = 'content-hub/recent';
export const SUBSCRIPTIONS_KEY = 'content-hub/subscriptions';
export const EVENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Index length behind `hub events` and (later) the daily digest. */
export const EVENT_HISTORY_LIMIT = 200;
/** One slow conversation must not hold every later event's ack. */
export const SEND_TIMEOUT_MS = 15_000;
export const SUBSCRIPTION_LIMIT = 20;
export const DEFAULT_LEVELS: readonly EventLevel[] = ['urgent', 'normal'];

export type SendToTarget = (target: DeliveryTarget, text: string) => Promise<unknown>;

export interface ContentHubOptions {
  readonly state: HubState;
  readonly send: SendToTarget;
  /** Whether the plugin is enabled in that conversation (ADR 0050). */
  readonly isEnabledFor?: (target: DeliveryTarget) => boolean;
  readonly warn?: (message: string) => void;
  readonly now?: () => number;
  /** Platform display names from the latest PostDeck hello. */
  readonly platformName?: (id: string) => string | undefined;
}

export class ContentHub {
  readonly #options: ContentHubOptions;
  readonly #now: () => number;

  constructor(options: ContentHubOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Record one event and notify subscribers. Returns false for a duplicate (PostDeck resends
   * unacknowledged events after a reconnect); a duplicate is only notified if the first copy was
   * stored but its notification never finished.
   */
  async receive(event: HubEvent): Promise<boolean> {
    const key = eventKey(event.id);
    const receivedAt = this.#now();
    let fresh = false;
    let pending = false;
    await this.#options.state.update<StoredEvent>(key, current => {
      fresh = current === undefined;
      pending = fresh || current?.notified === false;
      return current ?? { ...event, receivedAt, notified: false };
    }, { ttlMs: EVENT_TTL_MS });
    if (fresh) {
      await this.#options.state.update<RecentEntry[]>(RECENT_KEY, current =>
        [...(current ?? []).filter(entry => entry.key !== key), { key, receivedAt }].slice(-EVENT_HISTORY_LIMIT));
    }
    if (pending) {
      await this.#notify(event);
      await this.#options.state.update<StoredEvent>(key, current => current && { ...current, notified: true }, { ttlMs: EVENT_TTL_MS });
    }
    return fresh;
  }

  async recentEvents(limit = 10): Promise<readonly StoredEvent[]> {
    const entries = (await this.#options.state.get<RecentEntry[]>(RECENT_KEY) ?? []).slice(-limit).reverse();
    const events = await Promise.all(entries.map(entry => this.#options.state.get<StoredEvent>(entry.key)));
    return events.filter((event): event is StoredEvent => event !== undefined);
  }

  async subscriptions(): Promise<readonly Subscription[]> {
    return await this.#options.state.get<Subscription[]>(SUBSCRIPTIONS_KEY) ?? [];
  }

  /** Subscribe a conversation (replacing its previous levels). */
  async subscribe(target: DeliveryTarget, levels: readonly EventLevel[], createdBy: string): Promise<Subscription> {
    const subscription: Subscription = { target, levels: [...new Set(levels)], createdBy, createdAt: this.#now() };
    let full = false;
    await this.#options.state.update<Subscription[]>(SUBSCRIPTIONS_KEY, current => {
      const others = (current ?? []).filter(item => !sameTarget(item.target, target));
      full = others.length >= SUBSCRIPTION_LIMIT;
      return full ? current : [...others, subscription];
    });
    if (full) throw new ContentHubInputError(`最多 ${SUBSCRIPTION_LIMIT} 个会话订阅通知，先取消一个`);
    return subscription;
  }

  async unsubscribe(target: DeliveryTarget): Promise<boolean> {
    let removed = false;
    await this.#options.state.update<Subscription[]>(SUBSCRIPTIONS_KEY, current => {
      const list = current ?? [];
      const next = list.filter(item => !sameTarget(item.target, target));
      removed = next.length !== list.length;
      return next;
    });
    return removed;
  }

  /** Tell subscribers of `level` something that is not a PostDeck event (e.g. lost events). */
  async notice(level: EventLevel, text: string): Promise<void> {
    await this.#broadcast(level, text);
  }

  describeEvent(event: HubEvent): string {
    return formatEvent(event, this.#options.platformName);
  }

  async #notify(event: HubEvent): Promise<void> {
    await this.#broadcast(event.level, this.describeEvent(event));
  }

  async #broadcast(level: EventLevel, text: string): Promise<void> {
    for (const subscription of await this.subscriptions()) {
      if (!subscription.levels.includes(level)) continue;
      if (this.#options.isEnabledFor && !this.#options.isEnabledFor(subscription.target)) continue;
      try {
        await withTimeout(this.#options.send(subscription.target, text), SEND_TIMEOUT_MS);
      } catch (error) {
        // One unreachable conversation must not stop the others or the ack.
        this.#options.warn?.(`内容通知发送失败 ${subscription.target.endpoint.adapter}:${subscription.target.kind}:${subscription.target.id}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

export function eventKey(id: string): string {
  return `${EVENT_KEY_PREFIX}${createHash('sha256').update(id).digest('hex').slice(0, 40)}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`发送超过 ${ms / 1000} 秒`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class ContentHubInputError extends Error {
  override readonly name = 'ContentHubInputError';
}

const LEVEL_MARK: Readonly<Record<EventLevel, string>> = { urgent: '🔴', normal: '🔵', quiet: '⚪' };

export function formatEvent(event: HubEvent, platformName?: (id: string) => string | undefined): string {
  const what = EVENT_KIND_LABELS[event.kind] ?? event.kind;
  const where = event.platform ? platformName?.(event.platform) ?? event.platform : event.origin === 'factory' ? '自影' : 'PostDeck';
  const lines = [`${LEVEL_MARK[event.level]} ${where}｜${what}`];
  if (event.title) lines.push(`标题：${event.title}`);
  if (event.account) lines.push(`账号：${event.account}`);
  if (event.reason) lines.push(`原因：${event.reason}`);
  if (event.source?.tag) lines.push(`内容：${event.source.tag}`);
  if (event.url) lines.push(event.url);
  else {
    const link = event.actions?.find((action): action is { label: string; url: string } => 'url' in action);
    if (link) lines.push(`${link.label}：${link.url}`);
  }
  return lines.join('\n');
}

/** Parse `urgent,normal` / `全部` / `紧急 普通` into levels; empty input gives the default. */
export function parseLevels(input: string | undefined): readonly EventLevel[] {
  const text = (input ?? '').trim();
  if (!text) return DEFAULT_LEVELS;
  const words = text.split(/[\s,，、]+/u).filter(Boolean);
  const levels = new Set<EventLevel>();
  for (const word of words) {
    const level = LEVEL_WORDS[word.toLowerCase()];
    if (level === 'all') EVENT_LEVELS.forEach(item => levels.add(item));
    else if (level) levels.add(level);
    else throw new ContentHubInputError(`不认识的级别「${word}」，可用：紧急 / 普通 / 安静 / 全部`);
  }
  return [...levels];
}

const LEVEL_WORDS: Readonly<Record<string, EventLevel | 'all'>> = {
  urgent: 'urgent', 紧急: 'urgent', normal: 'normal', 普通: 'normal', quiet: 'quiet', 安静: 'quiet',
  all: 'all', 全部: 'all',
};

export const LEVEL_NAMES: Readonly<Record<EventLevel, string>> = { urgent: '紧急', normal: '普通', quiet: '安静' };

export function describeHello(hello: HelloInfo): string[] {
  return hello.platforms.map(p => `· ${p.name}：${loginText(p.login)}，自动发布${p.autoPublish ? '开' : '关'}`);
}

function loginText(login: string): string {
  if (login === 'logged-in') return '已登录';
  if (login === 'logged-out') return '未登录';
  return login === 'unknown' ? '登录状态未知' : login;
}

export function sameTarget(a: DeliveryTarget, b: DeliveryTarget): boolean {
  return a.endpoint.adapter === b.endpoint.adapter && a.endpoint.id === b.endpoint.id && a.kind === b.kind && a.id === b.id
    && (a.parent?.kind ?? null) === (b.parent?.kind ?? null) && (a.parent?.id ?? null) === (b.parent?.id ?? null)
    && (a.threadId ?? null) === (b.threadId ?? null);
}

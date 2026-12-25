import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ensureDatabaseIndex, type StructuredDatabase } from '@zhin.js/database';
import { retryRelationalOperation, type DatabaseHost, type DatabaseHostModel } from '@zhin.js/kernel';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  ProviderBudgetError,
  type InferenceMeter,
  type InferenceMeterCall,
  type InferenceMeterOutcome,
  type InferenceMeterTicket,
  type ProviderBudgetReason,
} from '@zhin.js/ai/provider';
import { estimatePromptTokens } from '../prompt/estimate-tokens.js';
import { NANO, hasCostLimit, type SpendCustomer, type SpendLimit, type SpendSettings } from './config.js';
import { costOf, estimateInput, priceOf, reservedOutput, serviceName, type SpendAmount } from './pricing.js';
import { resolveSpendTarget, spendCustomerOf, spendSource } from './target.js';

export const AI_SPEND_TABLE = 'ai_spend_calls';
/** A reservation this old belongs to a process that died mid-request; it then counts its input only. */
const STALE_RESERVATION_MS = 60 * 60_000;
const STALE_SWEEP_MS = 10 * 60_000;
const PRUNE_MS = 24 * 60 * 60_000;
/** Earlier days of the period hardly change (a request running over midnight): re-read this often. */
const CLOSED_DAYS_TTL_MS = 5 * 60_000;
const WARN_RATIO = 0.8;
const RESERVE_ATTEMPTS = 4;
const RESERVE_RETRY_MS = 40;
const MAX_UNASSIGNED_SOURCES = 20;

const logger = getLogger('ai.budget');

interface Totals { cost: number; tokens: number }
type Sums = Map<string, Totals>;

export interface AiSpendTotals {
  /** In `currency` units; requests recorded under another currency count tokens only. */
  readonly cost: number;
  readonly tokens: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly images: number;
  readonly calls: number;
  /** Requests whose service reported no usage: tokens and cost are estimates. */
  readonly estimatedCalls: number;
  /** Requests on models without a price: tokens are counted, cost is not. */
  readonly unpricedCalls: number;
}
export interface AiSpendModel extends AiSpendTotals { readonly service: string; readonly model: string }
/** Spent and set aside in the running period, against the limits (absent: no limit). */
export interface AiSpendPeriodUse { readonly cost: number; readonly tokens: number; readonly maxCost?: number; readonly maxTokens?: number }
export interface AiSpendCustomer extends AiSpendTotals {
  readonly id: string;
  readonly name: string;
  /** False for a customer that is no longer in `ai.budget.customers`. */
  readonly configured: boolean;
  readonly current: AiSpendPeriodUse;
  readonly models: readonly AiSpendModel[];
}
export interface AiSpendReport {
  readonly enabled: boolean;
  readonly currency?: string;
  readonly timeZone?: string;
  readonly period?: 'day' | 'month';
  /** The running limit period, first and last day (`YYYY-MM-DD`). */
  readonly currentPeriod?: Readonly<{ from: string; to: string }>;
  readonly current?: AiSpendPeriodUse;
  /** The reported days, both included. */
  readonly range?: Readonly<{ from: string; to: string }>;
  readonly total?: AiSpendTotals;
  readonly customers?: readonly AiSpendCustomer[];
  /** Requests of chats no customer claims, and requests of no chat; `sources` can be pasted into `conversations`. */
  readonly unassigned?: AiSpendTotals & Readonly<{ models: readonly AiSpendModel[]; sources: readonly (AiSpendTotals & Readonly<{ source: string }>)[] }>;
}

export interface SpendLedgerOptions { readonly database: DatabaseHost; readonly now?: () => number }

/**
 * The deployment's AI spend: one row per model request in the project database. A limited request
 * first writes its reservation and then reads the period's sum, so several short-lived processes
 * sharing one database cannot pass a limit together; after the answer the row holds the real cost.
 */
export class SpendLedger implements InferenceMeter {
  readonly #database: DatabaseHost;
  readonly #now: () => number;
  #settings?: SpendSettings;
  #closed?: Readonly<{ key: string; at: number; sums: Sums }>;
  #sweptAt = 0;
  #prunedAt = 0;
  readonly #warned = new Set<string>();

  constructor(options: SpendLedgerOptions) {
    this.#database = options.database;
    this.#now = options.now ?? Date.now;
    const pg = options.database.dialect === 'pg';
    const text = (length: number, extra: Record<string, unknown> = {}) => ({ type: 'text', ...(pg ? {} : { length }), exact: true, nullable: false, ...extra });
    const integer = { type: 'bigint', nullable: false };
    if (!this.#supported()) return;
    options.database.define(AI_SPEND_TABLE, {
      id: text(64, { primary: true }),
      day: text(10),
      at: integer,
      status: text(16),
      customer: text(64),
      source: text(200),
      service: text(191),
      model: text(191),
      currency: text(16),
      calls: integer,
      input_tokens: integer,
      output_tokens: integer,
      cache_read_tokens: integer,
      cache_write_tokens: integer,
      tokens: integer,
      images: integer,
      cost: integer,
      held_tokens: integer,
      held_cost: integer,
      estimated: integer,
      unpriced: integer,
    });
  }

  get settings(): SpendSettings | undefined { return this.#settings; }

  /** Applies a generation's `ai.budget`; returns the previous one so a failed switch can restore it. */
  async configure(settings: SpendSettings | undefined): Promise<SpendSettings | undefined> {
    const previous = this.#settings;
    if (settings) {
      if (!this.#supported()) throw new Error('ai.budget needs a SQLite, MySQL or PostgreSQL project database');
      const raw = this.#database.getRawDatabase() as StructuredDatabase | undefined;
      if (raw) {
        await ensureDatabaseIndex(raw, AI_SPEND_TABLE, 'ai_spend_calls_day', [{ name: 'day' }]);
        await ensureDatabaseIndex(raw, AI_SPEND_TABLE, 'ai_spend_calls_status_at', [{ name: 'status' }, { name: 'at' }]);
      }
      if (hasCostLimit(settings) && settings.prices.size === 0) {
        logger.warn(formatCompact({ op: 'ai_budget_no_prices', detail: '设置了 ai.budget 的金额上限，但没有配置 prices：受上限约束的模型请求会全部被拒绝' }));
      }
    }
    this.#settings = settings;
    this.#closed = undefined;
    this.#warned.clear();
    return previous;
  }

  async begin(call: InferenceMeterCall): Promise<InferenceMeterTicket | undefined> {
    const settings = this.#settings;
    // A user's own model account is paid by that user.
    if (!settings || call.binding.account.ownerId !== call.context.hostOwnerId) return undefined;
    const target = resolveSpendTarget(call.context);
    const customer = settings.customers.get(spendCustomerOf(settings, target) ?? '');
    const price = priceOf(settings, call.binding, call.request.kind);
    const limited = [settings.limit, customer?.limit].some(limit => limit?.cost !== undefined || limit?.tokens !== undefined);
    if (!price && (settings.limit.cost !== undefined || customer?.limit.cost !== undefined)) {
      throw this.#refuse(settings, 'unpriced', customer, `${serviceName(call.binding)}/${call.binding.model.id}`);
    }
    const input: SpendAmount = { input: estimateInput(call.request), output: 0, cacheRead: 0, cacheWrite: 0,
      images: call.request.kind === 'image' ? 1 : 0 };
    const held: SpendAmount = { ...input, output: reservedOutput(call.binding, call.request) };
    const now = this.#now();
    const row = {
      id: randomUUID(), day: dayOf(now, settings.timeZone), at: now, customer: customer?.id ?? '', source: spendSource(target),
      service: serviceName(call.binding).slice(0, 191), model: call.binding.model.id.slice(0, 191),
      currency: settings.currency, calls: 1, unpriced: price ? 0 : 1,
    };
    const amounts = (amount: SpendAmount, hold: SpendAmount) => ({
      input_tokens: amount.input, output_tokens: amount.output, cache_read_tokens: amount.cacheRead, cache_write_tokens: amount.cacheWrite,
      tokens: amount.input + amount.output, images: amount.images, cost: costOf(price, amount),
      held_tokens: hold.input + hold.output, held_cost: costOf(price, hold),
    });
    if (limited) {
      let refusal: ProviderBudgetReason | undefined;
      try {
        await this.#sweep(settings, now);
        const reservation = { ...row, ...amounts(input, held), status: 'reserved', estimated: 1 };
        for (let attempt = 1; ; attempt++) {
          await this.#insert(reservation);
          refusal = await this.#exceeded(settings, customer, row.day);
          if (!refusal) break;
          await this.#remove(row.id);
          // Parallel requests that will all be refused count against each other: when there is room without them, ask again.
          if (attempt === RESERVE_ATTEMPTS || await this.#exceeded(settings, customer, row.day, { cost: reservation.held_cost, tokens: reservation.held_tokens })) break;
          await delay(RESERVE_RETRY_MS * attempt * (0.5 + Math.random()));
        }
      } catch (error) {
        // Without the ledger the limit cannot be kept, so the request is refused.
        await this.#remove(row.id).catch(() => undefined);
        throw this.#refuse(settings, 'ledger-unavailable', customer, error instanceof Error ? error.message : String(error));
      }
      if (refusal) throw this.#refuse(settings, refusal, customer);
    }
    let settled = false;
    return Object.freeze({
      settle: async (outcome: InferenceMeterOutcome) => {
        if (settled) return;
        settled = true;
        try {
          if (outcome.kind === 'rejected') { if (limited) await this.#remove(row.id); return; }
          const { amount, estimated } = settledAmount(input, outcome);
          const final = { ...amounts(amount, amount), status: 'settled', estimated: estimated ? 1 : 0 };
          if (limited) await retryRelationalOperation(() => this.#model().update(final).where({ id: row.id }));
          else await this.#insert({ ...row, ...final });
          if (this.#closed && row.day !== dayOf(this.#now(), settings.timeZone)) this.#closed = undefined;
        } catch (error) {
          // A reservation that could not be settled stays and keeps counting; an unlimited one is only missing from reports.
          logger.warn(formatCompact({ op: 'ai_spend_settle', status: 'failed', reserved: limited, error: error instanceof Error ? error.message : String(error) }));
        }
      },
    });
  }

  /** Spend of the days `from` to `to` (default: the running period), by customer and model. */
  async report(range: Readonly<{ from?: string; to?: string }> = {}): Promise<AiSpendReport> {
    const settings = this.#settings;
    if (!settings) return Object.freeze({ enabled: false });
    const today = dayOf(this.#now(), settings.timeZone);
    const currentPeriod = { from: periodStart(today, settings.period), to: today };
    const from = range.from ?? currentPeriod.from, to = range.to ?? today;
    await this.#sweep(settings, this.#now());
    const use = await this.#periodSums(settings, today, true);
    const days = { day: { $gte: from, $lte: to } };
    const [byModel, bySource] = await Promise.all([
      this.#totals(days, ['customer', 'service', 'model', 'currency'], settings),
      this.#totals({ ...days, customer: '' }, ['source', 'currency'], settings),
    ]);
    const modelsOf = (id: string): readonly AiSpendModel[] => merged(byModel.filter(row => row.key.customer === id), row => JSON.stringify([row.key.service, row.key.model]))
      .map(row => Object.freeze({ service: row.key.service!, model: row.key.model!, ...view(row.totals) }));
    const totalOf = (id?: string) => view(sum(byModel.filter(row => id === undefined || row.key.customer === id).map(row => row.totals)));
    const ids = [...new Set([...settings.customers.keys(), ...byModel.map(row => row.key.customer!).filter(Boolean)])];
    const customers = ids.map((id): AiSpendCustomer => {
      const customer = settings.customers.get(id);
      return Object.freeze({ id, name: customer?.name ?? id, configured: customer !== undefined, ...totalOf(id),
        current: periodUse(use.get(id), customer?.limit), models: modelsOf(id) });
    }).sort((left, right) => right.cost - left.cost || right.tokens - left.tokens);
    const sources = merged(bySource.filter(row => row.key.source), row => row.key.source!)
      .slice(0, MAX_UNASSIGNED_SOURCES).map(row => Object.freeze({ source: row.key.source!, ...view(row.totals) }));
    return Object.freeze({ enabled: true, currency: settings.currency, timeZone: settings.timeZone, period: settings.period,
      currentPeriod, current: periodUse(totalUse(use), settings.limit), range: { from, to }, total: totalOf(), customers,
      unassigned: Object.freeze({ ...totalOf(''), models: modelsOf(''), sources }) });
  }

  #supported(): boolean { return ['sqlite', 'mysql', 'pg'].includes(this.#database.dialect); }

  #model(): DatabaseHostModel {
    const model = this.#database.started ? this.#database.models.get(AI_SPEND_TABLE) : undefined;
    if (!model?.aggregate) throw new Error('The project database is not ready');
    return model;
  }

  async #insert(row: Record<string, unknown>): Promise<void> {
    // Not retried on a duplicate id: that can only be this same row, already written.
    await this.#model().insert(row);
  }
  async #remove(id: string): Promise<void> {
    await retryRelationalOperation(() => this.#model().delete().where({ id }));
  }

  /** Per customer ('' for none): what the period has spent and set aside. */
  async #periodSums(settings: SpendSettings, today: string, fresh = false): Promise<Sums> {
    const start = periodStart(today, settings.period);
    const read = async (day: unknown): Promise<Sums> => {
      const sums: Sums = new Map();
      for (const row of await this.#model().aggregate!().sum('held_cost', 'cost').sum('held_tokens', 'tokens').where({ day }).groupBy('customer', 'currency')) {
        const totals = sums.get(String(row.customer)) ?? { cost: 0, tokens: 0 };
        if (row.currency === settings.currency) totals.cost += Number(row.cost ?? 0);
        totals.tokens += Number(row.tokens ?? 0);
        sums.set(String(row.customer), totals);
      }
      return sums;
    };
    const sums = await read(today);
    if (start === today) return sums;
    const key = `${start}/${today}`, now = this.#now();
    let closed = this.#closed;
    if (fresh || closed?.key !== key || now - closed.at > CLOSED_DAYS_TTL_MS) {
      closed = { key, at: now, sums: await read({ $gte: start, $lt: today }) };
      if (this.#settings === settings) this.#closed = closed;
    }
    for (const [customer, totals] of closed.sums) {
      const own = sums.get(customer);
      sums.set(customer, { cost: (own?.cost ?? 0) + totals.cost, tokens: (own?.tokens ?? 0) + totals.tokens });
    }
    return sums;
  }

  async #exceeded(settings: SpendSettings, customer: SpendCustomer | undefined, day: string, extra: Totals = { cost: 0, tokens: 0 }): Promise<ProviderBudgetReason | undefined> {
    const sums = await this.#periodSums(settings, day);
    const plus = (used: Totals | undefined): Totals => ({ cost: (used?.cost ?? 0) + extra.cost, tokens: (used?.tokens ?? 0) + extra.tokens });
    const check = (used: Totals, limit: SpendLimit | undefined, scope: 'customer' | 'total', name: string): ProviderBudgetReason | undefined => {
      if (!limit) return undefined;
      if (limit.cost !== undefined && used.cost > limit.cost) return `${scope}-cost`;
      if (limit.tokens !== undefined && used.tokens > limit.tokens) return `${scope}-tokens`;
      const ratio = Math.max(limit.cost ? used.cost / limit.cost : 0, limit.tokens ? used.tokens / limit.tokens : 0);
      if (ratio >= WARN_RATIO) this.#warnOnce(settings, `near:${scope}:${name}`, { op: 'ai_budget_near_limit', scope: name, used: `${Math.floor(ratio * 100)}%`,
        period: settings.period, detail: 'AI 花费快到上限了' });
      return undefined;
    };
    return check(plus(customer && sums.get(customer.id)), customer?.limit, 'customer', customer?.id ?? '')
      ?? check(plus(totalUse(sums)), settings.limit, 'total', 'total');
  }

  #refuse(settings: SpendSettings, reason: ProviderBudgetReason, customer: SpendCustomer | undefined, detail?: string): ProviderBudgetError {
    const scope = reason.startsWith('total') ? 'total' : customer?.id ?? 'unassigned';
    const hint = reason === 'unpriced' ? `这个模型没有配置价格，金额上限无法执行，请求已拒绝；请在 ai.budget.prices 里补上：${detail}`
      : reason === 'ledger-unavailable' ? `花费账本读写失败，无法确认是否超出上限，请求已拒绝：${detail}`
        : '已达到 ai.budget 的上限，本周期内新的模型请求会被拒绝';
    this.#warnOnce(settings, `${reason}:${scope}:${reason === 'unpriced' ? detail : ''}`, { op: 'ai_budget_refused', reason, scope, period: settings.period, detail: hint });
    return new ProviderBudgetError(reason, customer?.id);
  }

  /** One line per period and subject: a busy group would otherwise fill the log. */
  #warnOnce(settings: SpendSettings, key: string, fields: Parameters<typeof formatCompact>[0]): void {
    const period = periodStart(dayOf(this.#now(), settings.timeZone), settings.period);
    if (this.#warned.size > 1_000) this.#warned.clear();
    if (this.#warned.has(`${period}:${key}`)) return;
    this.#warned.add(`${period}:${key}`);
    logger.warn(formatCompact(fields));
  }

  /** Releases reservations of dead processes and, once a day, drops rows past the retention. */
  async #sweep(settings: SpendSettings, now: number): Promise<void> {
    if (now - this.#sweptAt < STALE_SWEEP_MS) return;
    this.#sweptAt = now;
    const model = this.#model();
    const stale = await model.select('id', 'cost', 'tokens').where({ status: 'reserved', at: { $lt: now - STALE_RESERVATION_MS } }).limit(200);
    for (const row of stale) {
      await model.update({ status: 'settled', held_cost: Number(row.cost), held_tokens: Number(row.tokens) }).where({ id: row.id, status: 'reserved' });
    }
    if (stale.length) this.#closed = undefined;
    if (now - this.#prunedAt < PRUNE_MS) return;
    this.#prunedAt = now;
    await model.delete().where({ day: { $lt: dayOf(now - settings.retentionDays * 86_400_000, settings.timeZone) } });
  }

  async #totals(where: Record<string, unknown>, keys: readonly string[], settings: SpendSettings): Promise<{ key: Record<string, string>; totals: Counted }[]> {
    let query = this.#model().aggregate!();
    for (const field of COUNTED) query = query.sum(field, `total_${field}`);
    const rows = await query.where(where).groupBy(...keys);
    return rows.map(row => ({
      key: Object.fromEntries(keys.map(key => [key, String(row[key] ?? '')])),
      totals: Object.fromEntries(COUNTED.map(field => [field, field === 'cost' && row.currency !== settings.currency ? 0 : Number(row[`total_${field}`] ?? 0)])) as Counted,
    }));
  }
}

const COUNTED = ['cost', 'tokens', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'images', 'calls', 'estimated', 'unpriced'] as const;
type Counted = Record<typeof COUNTED[number], number>;

function sum(rows: readonly Counted[]): Counted {
  return Object.fromEntries(COUNTED.map(field => [field, rows.reduce((total, row) => total + row[field], 0)])) as Counted;
}
/** Rows that differ only in currency become one, most expensive first. */
function merged<R extends { totals: Counted }>(rows: readonly R[], keyOf: (row: R) => string): R[] {
  const groups = new Map<string, R[]>();
  for (const row of rows) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row]);
  return [...groups.values()].map(group => ({ ...group[0]!, totals: sum(group.map(row => row.totals)) }))
    .sort((left, right) => right.totals.cost - left.totals.cost || right.totals.tokens - left.totals.tokens);
}
function view(totals: Counted): AiSpendTotals {
  return Object.freeze({ cost: totals.cost / NANO, tokens: totals.tokens, inputTokens: totals.input_tokens, outputTokens: totals.output_tokens,
    cacheReadTokens: totals.cache_read_tokens, images: totals.images, calls: totals.calls, estimatedCalls: totals.estimated, unpricedCalls: totals.unpriced });
}
function totalUse(sums: Sums): Totals {
  const total = { cost: 0, tokens: 0 };
  for (const { cost, tokens } of sums.values()) { total.cost += cost; total.tokens += tokens; }
  return total;
}
function periodUse(used: Totals | undefined, limit: SpendLimit | undefined): AiSpendPeriodUse {
  return Object.freeze({ cost: (used?.cost ?? 0) / NANO, tokens: used?.tokens ?? 0,
    ...(limit?.cost !== undefined ? { maxCost: limit.cost / NANO } : {}), ...(limit?.tokens !== undefined ? { maxTokens: limit.tokens } : {}) });
}
function settledAmount(input: SpendAmount, outcome: Exclude<InferenceMeterOutcome, { kind: 'rejected' }>): { amount: SpendAmount; estimated: boolean } {
  if (outcome.kind === 'interrupted') return { amount: input, estimated: true };
  if (outcome.images !== undefined) return { amount: { ...input, images: outcome.images }, estimated: false };
  if (outcome.usage) return { amount: { ...outcome.usage, images: 0 }, estimated: false };
  return { amount: { ...input, output: estimatePromptTokens(outcome.text ?? '') }, estimated: true };
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** `YYYY-MM-DD` of `at` in `timeZone`. */
export function dayOf(at: number, timeZone: string): string {
  let format = formats.get(timeZone);
  if (!format) formats.set(timeZone, format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  const parts = Object.fromEntries(format.formatToParts(at).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function periodStart(day: string, period: 'day' | 'month'): string {
  return period === 'day' ? day : `${day.slice(0, 7)}-01`;
}

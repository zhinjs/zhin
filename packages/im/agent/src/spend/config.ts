/** `ai.budget`: prices, customers and hard spending limits. Absent: nothing is priced, recorded or limited. */
export interface AiBudgetConfig {
  /** Currency of every price and limit; a label only, nothing is converted. Default `CNY`. */
  currency?: string;
  /** IANA zone the day and month boundaries follow. Default: the process time zone. */
  timeZone?: string;
  /** What the limits cover: a calendar `month` (default) or `day`. */
  period?: 'day' | 'month';
  /** Limit of the whole deployment per period, including chats of no customer. 0 or absent: no limit. */
  maxCost?: number;
  maxTokens?: number;
  /** Days the per-request ledger is kept. Default 400, at least 62. */
  retentionDays?: number;
  /** Keys: `<service>/<model>` (its label, else its driver; or its id), `<model>` or `*`; the most specific one applies. */
  prices?: Readonly<Record<string, AiModelPrice>>;
  customers?: readonly AiBudgetCustomer[];
}
/** Price per one million tokens, and per generated image. */
export interface AiModelPrice {
  input?: number;
  output?: number;
  /** Cached input; default: `input`. */
  cacheRead?: number;
  /** Input written to the cache; default: `input`. */
  cacheWrite?: number;
  image?: number;
}
export interface AiBudgetCustomer {
  id: string;
  name?: string;
  /** Bot accounts used only for this customer: `<platform>:<account id>`. */
  accounts?: readonly string[];
  /** Single chats: `<platform>:<chat id>` or `<platform>:<private|group|channel>:<chat id>`; wins over `accounts`. */
  conversations?: readonly string[];
  maxCost?: number;
  maxTokens?: number;
}

/** Money is kept in whole billionths of the currency unit, so sums are exact in every database. */
export const NANO = 1_000_000_000;
export const DEFAULT_SPEND_RETENTION_DAYS = 400;
export const MIN_SPEND_RETENTION_DAYS = 62;

export interface SpendLimit { readonly cost?: number; readonly tokens?: number }
/** Nano currency units per token / image. */
export interface SpendPrice {
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly image?: number;
}
export interface SpendCustomer { readonly id: string; readonly name: string; readonly limit: SpendLimit }
export interface SpendSettings {
  readonly currency: string;
  readonly timeZone: string;
  readonly period: 'day' | 'month';
  readonly limit: SpendLimit;
  readonly retentionDays: number;
  readonly prices: ReadonlyMap<string, SpendPrice>;
  readonly customers: ReadonlyMap<string, SpendCustomer>;
  /** Chat / account address to customer id; see `target.ts` for the key forms. */
  readonly conversations: ReadonlyMap<string, string>;
  readonly accounts: ReadonlyMap<string, string>;
}

function fail(path: string, message: string): never {
  throw new TypeError(`ai.budget${path ? `.${path}` : ''} ${message}`);
}
function record(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object');
  // A misspelt limit must not silently mean "no limit".
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(path, `has an unknown key "${key}" (allowed: ${keys.join(', ')})`);
  return value as Record<string, unknown>;
}
/** Numbers read from the environment (`${AI_MAX_COST}`) arrive as text. */
function numeric(value: unknown): unknown {
  return typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
}
function amount(raw: unknown, path: string): number | undefined {
  const value = numeric(raw);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000) fail(path, 'must be a number from 0 to 1000000');
  return value;
}
function limit(input: Record<string, unknown>, path: string): SpendLimit {
  const cost = amount(input.maxCost, `${path}maxCost`);
  const tokens = numeric(input.maxTokens);
  if (tokens !== undefined && tokens !== null && (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens < 0)) {
    fail(`${path}maxTokens`, 'must be a non-negative integer');
  }
  return Object.freeze({ ...(cost ? { cost: Math.round(cost * NANO) } : {}), ...(tokens ? { tokens: tokens as number } : {}) });
}
function price(value: unknown, path: string): SpendPrice {
  const input = record(value, path, ['input', 'output', 'cacheRead', 'cacheWrite', 'image']);
  const perToken = (key: string) => {
    const cost = amount(input[key], `${path}.${key}`);
    return cost === undefined ? undefined : cost * NANO / 1_000_000;
  };
  const [inputPrice, output, cacheRead, cacheWrite] = ['input', 'output', 'cacheRead', 'cacheWrite'].map(perToken);
  const image = amount(input.image, `${path}.image`);
  if ((inputPrice === undefined) !== (output === undefined)) fail(path, 'needs both input and output');
  if (inputPrice === undefined && (cacheRead !== undefined || cacheWrite !== undefined || image === undefined)) fail(path, 'needs input and output, or image');
  return Object.freeze({
    ...(inputPrice === undefined ? {} : { input: inputPrice, output, cacheRead: cacheRead ?? inputPrice, cacheWrite: cacheWrite ?? inputPrice }),
    ...(image === undefined ? {} : { image: image * NANO }),
  });
}
function addresses(value: unknown, path: string, customer: string, into: Map<string, string>): void {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) fail(path, 'must be a list');
  value.forEach((item: unknown, index) => {
    const address = typeof item === 'string' ? item.trim() : '';
    if (!/^[^:\s]+:\S/u.test(address)) fail(`${path}[${index}]`, 'must look like "<platform>:<id>"');
    const owner = into.get(address);
    if (owner !== undefined && owner !== customer) fail(`${path}[${index}]`, `"${address}" already belongs to customer "${owner}"`);
    into.set(address, customer);
  });
}

/** Validates `ai.budget`; `undefined` when the section is absent. */
export function resolveAiBudget(value: unknown): SpendSettings | undefined {
  if (value === undefined || value === null) return undefined;
  const input = record(value, '', ['currency', 'timeZone', 'period', 'maxCost', 'maxTokens', 'retentionDays', 'prices', 'customers']);
  const currency = input.currency ?? 'CNY';
  if (typeof currency !== 'string' || !/^\S{1,16}$/u.test(currency)) fail('currency', 'must be a short code such as CNY');
  const timeZone = input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: timeZone as string }); } catch { fail('timeZone', 'must be an IANA time zone such as Asia/Shanghai'); }
  if (typeof timeZone !== 'string') fail('timeZone', 'must be an IANA time zone such as Asia/Shanghai');
  const period = input.period ?? 'month';
  if (period !== 'day' && period !== 'month') fail('period', 'must be "day" or "month"');
  const retentionDays = numeric(input.retentionDays) ?? DEFAULT_SPEND_RETENTION_DAYS;
  if (typeof retentionDays !== 'number' || !Number.isSafeInteger(retentionDays) || retentionDays < MIN_SPEND_RETENTION_DAYS) {
    fail('retentionDays', `must be an integer of at least ${MIN_SPEND_RETENTION_DAYS}`);
  }
  const prices = new Map<string, SpendPrice>();
  if (input.prices !== undefined && input.prices !== null) {
    if (typeof input.prices !== 'object' || Array.isArray(input.prices)) fail('prices', 'must be an object');
    for (const [model, entry] of Object.entries(input.prices)) prices.set(model.trim(), price(entry, `prices.${model}`));
  }
  const customers = new Map<string, SpendCustomer>(), conversations = new Map<string, string>(), accounts = new Map<string, string>();
  if (input.customers !== undefined && input.customers !== null) {
    if (!Array.isArray(input.customers)) fail('customers', 'must be a list');
    input.customers.forEach((entry: unknown, index) => {
      const path = `customers[${index}]`;
      const customer = record(entry, path, ['id', 'name', 'accounts', 'conversations', 'maxCost', 'maxTokens']);
      const id = customer.id;
      if (typeof id !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u.test(id)) fail(`${path}.id`, 'must be 1 to 64 letters, digits, "_", "." or "-"');
      if (customers.has(id)) fail(`${path}.id`, `"${id}" is used twice`);
      if (customer.name !== undefined && (typeof customer.name !== 'string' || !customer.name.trim())) fail(`${path}.name`, 'must be text');
      customers.set(id, Object.freeze({ id, name: typeof customer.name === 'string' ? customer.name.trim() : id, limit: limit(customer, `${path}.`) }));
      addresses(customer.accounts, `${path}.accounts`, id, accounts);
      addresses(customer.conversations, `${path}.conversations`, id, conversations);
    });
  }
  return Object.freeze({ currency, timeZone, period, limit: limit(input, ''), retentionDays, prices, customers, conversations, accounts });
}

/** Whether any limit in money is set (then every model in use needs a price). */
export function hasCostLimit(settings: SpendSettings): boolean {
  return settings.limit.cost !== undefined || [...settings.customers.values()].some(customer => customer.limit.cost !== undefined);
}

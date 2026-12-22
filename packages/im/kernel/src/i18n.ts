import { createToken } from './token.js';
import type { DeliveryTarget } from './delivery-target.js';
import type { RuntimeSnapshot } from './snapshot.js';
import {
  canonicalizeLocale,
  DEFAULT_LOCALE,
  resolveLocale,
  type Locale,
  type MessageValues,
} from './i18n-core.js';

export {
  BUILTIN_LOCALES,
  canonicalizeLocale,
  createFormatter,
  createTranslator,
  DEFAULT_LOCALE,
  formatMessage,
  isLocale,
  lookupMessage,
  resolveLocale,
  resolveLocaleChain,
  SUPPORTED_LOCALES,
  type BuiltInLocale,
  type CreateTranslatorOptions,
  type FormatMessageOptions,
  type IntlFormatter,
  type Locale,
  type LocaleMessagesMap,
  type MessageTree,
  type MessageValue,
  type MessageValues,
  type NamespaceKeyOf,
  type NestedKeyOf,
  type SubtreeAt,
  type Translator,
} from './i18n-core.js';

/**
 * Strict `?locale=` of an HTTP route: absent yields `fallback`; one valid BCP-47 value yields its
 * canonical tag; an invalid, empty, or repeated value yields `undefined` (400).
 */
export function queryLocale(params: URLSearchParams, fallback: Locale = DEFAULT_LOCALE): Locale | undefined {
  const values = params.getAll('locale');
  if (values.length === 0) return fallback;
  if (values.length !== 1) return undefined;
  return canonicalizeLocale(values[0]);
}

/** Immutable project language, projected with the operation's generation. */
export const projectLocaleToken = createToken<Locale>('zhin.project-locale');

/**
 * The project language of a generation: the projected {@link projectLocaleToken}, else the Root's
 * `locale` configuration, else {@link DEFAULT_LOCALE}. Commands, messages and outbound share it.
 */
export function projectLocale(snapshot: RuntimeSnapshot): Locale {
  return resolveLocale(snapshot.resources.get(snapshot.root)?.get(projectLocaleToken.id)
    ?? (snapshot.config.get(snapshot.root) as { locale?: unknown } | undefined)?.locale);
}

/** Root-owned preferences; identity never comes from display names or profile text. */
export interface UserLocalePreferences {
  get(endpoint: DeliveryTarget['endpoint'], senderId: string): Promise<Locale | undefined>;
  set(endpoint: DeliveryTarget['endpoint'], senderId: string, locale: Locale): Promise<void>;
}
export const userLocalePreferencesToken = createToken<UserLocalePreferences>('zhin.user-locale-preferences');

export type MessageCatalog = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface FormatListOptions {
  /**
   * `list` (default) for short items: `a、b` / `a, b`; `comma` for longer phrases: `a，b` / `a, b`;
   * `semicolon` for clauses: `a；b` / `a; b`.
   */
  readonly separator?: 'list' | 'comma' | 'semicolon';
}

const CJK_SEPARATORS: Readonly<Record<NonNullable<FormatListOptions['separator']>, string>> = {
  list: '、',
  comma: '，',
  semicolon: '；',
};

const LATIN_SEPARATORS: Readonly<Record<NonNullable<FormatListOptions['separator']>, string>> = {
  list: ', ',
  comma: ', ',
  semicolon: '; ',
};

/**
 * Joins display items with the language's separator without adding a conjunction.
 */
export function formatList(locale: Locale | undefined, items: Iterable<string>, options: FormatListOptions = {}): string {
  const resolved = resolveLocale(locale);
  const lang = resolved.split('-')[0]?.toLowerCase() ?? 'zh';
  const sepKind = options.separator ?? 'list';
  const sep = lang === 'zh' || lang === 'ja' ? CJK_SEPARATORS[sepKind] : LATIN_SEPARATORS[sepKind];
  return [...items].join(sep);
}

export interface FormatDateTimeOptions {
  /** IANA zone; defaults to the process zone (`TZ`, else the system zone). */
  readonly timeZone?: string;
  /** `datetime` (default) `2026-11-15 00:15:56`, `date` `2026-11-15`, `time` `00:15:56`. */
  readonly part?: 'datetime' | 'date' | 'time';
}

const DATE_TIME_FORMATS = new Map<string, Intl.DateTimeFormat>();

/**
 * Date and time for CLI and log output: always `YYYY-MM-DD HH:mm:ss`, 24-hour.
 * An invalid date yields `-`.
 */
export function formatDateTime(value: number | Date, locale?: Locale, options: FormatDateTimeOptions = {}): string {
  void resolveLocale(locale);
  const time = value instanceof Date ? value.getTime() : value;
  if (typeof time !== 'number' || !Number.isFinite(time)) return '-';
  const zone = options.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  let format = DATE_TIME_FORMATS.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    DATE_TIME_FORMATS.set(zone, format);
  }
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(time)) parts[part.type] = part.value;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const clock = `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}:${parts.second}`;
  return options.part === 'date' ? date : options.part === 'time' ? clock : `${date} ${clock}`;
}

/**
 * @deprecated Use {@link createTranslator} with per-locale message trees (ADR 0071).
 * Kept so third-party plugins written against the bilingual catalog API keep working:
 * every entry must give `zh-CN` and `en` with the same placeholders; Chinese locales
 * (`zh-*`) read `zh-CN`, every other locale reads `en`.
 */
export function createMessages<const T extends MessageCatalog>(catalog: T) {
  const placeholders = (text: string) =>
    [...new Set([...text.matchAll(/\{([a-zA-Z][\w]*)\}/gu)].map((match) => match[1]!))].sort();
  const entries = Object.freeze(Object.fromEntries(Object.entries(catalog).map(([key, value]) => {
    if (typeof value['zh-CN'] !== 'string' || typeof value.en !== 'string'
      || JSON.stringify(placeholders(value['zh-CN'])) !== JSON.stringify(placeholders(value.en))) {
      throw new TypeError(`Invalid bilingual message catalog entry: ${key}`);
    }
    return [key, Object.freeze({ ...value })];
  }))) as T;
  return (locale: Locale | undefined, key: keyof T & string, values: MessageValues = {}): string => {
    const entry = entries[key];
    if (!Object.hasOwn(entries, key) || !entry) throw new TypeError(`Unknown message catalog entry: ${key}`);
    const text = resolveLocale(locale).toLowerCase().startsWith('zh') ? entry['zh-CN']! : entry.en!;
    return text.replace(/\{([a-zA-Z][\w]*)\}/gu, (_match, name: string) => {
      if (!Object.hasOwn(values, name)) throw new TypeError(`Missing message value: ${name}`);
      return String(values[name]);
    });
  };
}

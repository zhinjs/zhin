/**
 * Zero-dependency isomorphic i18n core inspired by `next-intl` (ADR 0071).
 *
 * Pure ES2022 (no Node-only APIs) so both Node services (`zhin.js/i18n`) and
 * browser Console pages (`@zhin.js/client`) share identical BCP-47 fallback
 * resolution, nested JSON namespaces, and lightweight ICU (`{var}`, `plural`,
 * `select`) formatting.
 */

export const BUILTIN_LOCALES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko'] as const);
export type BuiltInLocale = (typeof BUILTIN_LOCALES)[number];
/** Open BCP-47 display locale with autocomplete for built-in languages. */
export type Locale = BuiltInLocale | (string & {});
export const DEFAULT_LOCALE: BuiltInLocale = 'zh-CN';
export const SUPPORTED_LOCALES = BUILTIN_LOCALES;

export type MessageValue = string | number | boolean | Date;
export type MessageValues = Readonly<Record<string, MessageValue>>;

export interface MessageTree {
  readonly [key: string]: string | MessageTree;
}

export type LocaleMessagesMap = Readonly<Record<string, MessageTree>>;

/** Dot-separated leaf key paths of a nested message tree. */
export type NestedKeyOf<T> = string extends keyof T
  ? string
  : T extends MessageTree
    ? {
        [K in keyof T & string]: T[K] extends string
          ? K
          : T[K] extends MessageTree
            ? `${K}.${NestedKeyOf<T[K]>}`
            : never;
      }[keyof T & string]
    : string;

/** Dot-separated namespace paths pointing to nested subtrees. */
export type NamespaceKeyOf<T> = T extends MessageTree
  ? {
      [K in keyof T & string]: T[K] extends MessageTree
        ? K | `${K}.${NamespaceKeyOf<T[K]>}`
        : never;
    }[keyof T & string]
  : string;

/** Subtree at a dot-separated namespace path. */
export type SubtreeAt<T, NS extends string> = NS extends `${infer Head}.${infer Tail}`
  ? Head extends keyof T
    ? SubtreeAt<T[Head], Tail>
    : MessageTree
  : NS extends keyof T
    ? T[NS] extends MessageTree
      ? T[NS]
      : MessageTree
    : MessageTree;

const BCP47_TAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/u;

const TRADITIONAL_CHINESE_REGIONS = new Set(['TW', 'HK', 'MO']);

/** Normalize a raw locale string (e.g. `zh_cn`, `zh-Hant-TW`, `EN-us`) to a canonical BCP-47 tag. */
export function canonicalizeLocale(value: unknown): Locale | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replaceAll('_', '-');
  if (!trimmed || !BCP47_TAG_RE.test(trimmed)) return undefined;
  try {
    const canonical = Intl.getCanonicalLocales(trimmed)[0];
    if (!canonical) return undefined;
    // Normalize common Chinese script aliases so zh-Hans-CN -> zh-CN, zh-Hant-TW -> zh-TW.
    const lower = canonical.toLowerCase();
    if (lower === 'zh' || lower === 'zh-hans' || lower === 'zh-hans-cn') return 'zh-CN';
    if (lower === 'zh-hant' || lower === 'zh-hant-tw') return 'zh-TW';
    if (lower === 'zh-hant-hk') return 'zh-HK';
    if (lower === 'zh-hant-mo') return 'zh-MO';
    return canonical;
  } catch {
    return undefined;
  }
}

export function isLocale(value: unknown): value is Locale {
  return canonicalizeLocale(value) !== undefined;
}

/** Resolve a display locale with deterministic fallback to {@link DEFAULT_LOCALE}. */
export function resolveLocale(value: unknown, fallback: Locale = DEFAULT_LOCALE): Locale {
  return canonicalizeLocale(value) ?? canonicalizeLocale(fallback) ?? DEFAULT_LOCALE;
}

/**
 * Deterministic BCP-47 fallback chain:
 * - `zh-HK` -> `['zh-HK', 'zh-TW', 'zh-CN', 'en']`
 * - `en-GB` -> `['en-GB', 'en', 'zh-CN']`
 * - `ja-JP` -> `['ja-JP', 'ja', 'zh-CN', 'en']`
 */
export function resolveLocaleChain(
  locale: Locale | undefined,
  fallbackLocale: Locale = DEFAULT_LOCALE,
): readonly Locale[] {
  const chain: Locale[] = [];
  const pushUnique = (tag: string | undefined): void => {
    if (!tag) return;
    if (!chain.includes(tag)) chain.push(tag);
  };

  const primary = resolveLocale(locale, fallbackLocale);
  pushUnique(primary);

  const parts = primary.split('-');
  const lang = parts[0]?.toLowerCase() ?? '';
  const region = parts[parts.length - 1]?.toUpperCase() ?? '';

  if (lang === 'zh') {
    if (TRADITIONAL_CHINESE_REGIONS.has(region)) {
      pushUnique('zh-TW');
    }
    pushUnique('zh-CN');
  } else if (parts.length > 1) {
    pushUnique(lang);
  }

  pushUnique(canonicalizeLocale(fallbackLocale) ?? DEFAULT_LOCALE);
  pushUnique('en');
  return Object.freeze(chain);
}

function getNestedValue(tree: MessageTree | undefined, fullKey: string, pathSegments: readonly string[]): string | undefined {
  if (!tree) return undefined;
  if (Object.hasOwn(tree, fullKey) && typeof tree[fullKey] === 'string') return tree[fullKey];
  let cursor: string | MessageTree | undefined = tree;
  for (const segment of pathSegments) {
    if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, segment)) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

export function lookupMessage(
  messagesByLocale: LocaleMessagesMap,
  localeChain: readonly Locale[],
  fullKey: string,
): Readonly<{ template: string; matchedLocale: Locale }> | undefined {
  const segments = fullKey.split('.').filter(Boolean);
  if (segments.length === 0) return undefined;

  for (const loc of localeChain) {
    const tree = Object.hasOwn(messagesByLocale, loc) ? messagesByLocale[loc] : undefined;
    const hit = getNestedValue(tree, fullKey, segments);
    if (hit !== undefined) {
      return { template: hit, matchedLocale: loc };
    }
  }
  return undefined;
}

interface ParsedPluralOrSelect {
  readonly variable: string;
  readonly kind: 'plural' | 'select';
  readonly options: ReadonlyMap<string, string>;
}

const PLURAL_RULES_CACHE = new Map<string, Intl.PluralRules>();
const NUMBER_FORMAT_CACHE = new Map<string, Intl.NumberFormat>();

function getPluralRules(locale: string): Intl.PluralRules {
  let rules = PLURAL_RULES_CACHE.get(locale);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(locale);
    } catch {
      rules = new Intl.PluralRules('en');
    }
    PLURAL_RULES_CACHE.set(locale, rules);
  }
  return rules;
}

function formatNumberSimple(locale: string, value: number): string {
  let fmt = NUMBER_FORMAT_CACHE.get(locale);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(locale);
    } catch {
      fmt = new Intl.NumberFormat('en');
    }
    NUMBER_FORMAT_CACHE.set(locale, fmt);
  }
  return fmt.format(value);
}

function parseIcuExpression(expr: string): ParsedPluralOrSelect | undefined {
  const firstComma = expr.indexOf(',');
  if (firstComma === -1) return undefined;
  const secondComma = expr.indexOf(',', firstComma + 1);
  if (secondComma === -1) return undefined;

  const variable = expr.slice(0, firstComma).trim();
  const kind = expr.slice(firstComma + 1, secondComma).trim();
  if (!variable || (kind !== 'plural' && kind !== 'select')) return undefined;

  const body = expr.slice(secondComma + 1);
  const options = new Map<string, string>();
  let pos = 0;

  while (pos < body.length) {
    while (pos < body.length && /\s/u.test(body[pos]!)) pos += 1;
    if (pos >= body.length) break;

    const keyStart = pos;
    while (pos < body.length && !/[\s{]/u.test(body[pos]!)) pos += 1;
    const optionKey = body.slice(keyStart, pos).trim();
    while (pos < body.length && /\s/u.test(body[pos]!)) pos += 1;
    if (!optionKey || body[pos] !== '{') return undefined;

    pos += 1; // skip '{'
    const valStart = pos;
    let depth = 1;
    while (pos < body.length && depth > 0) {
      const ch = body[pos];
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      pos += 1;
    }
    if (depth !== 0) return undefined;
    options.set(optionKey, body.slice(valStart, pos - 1));
  }

  return { variable, kind, options };
}

export interface FormatMessageOptions {
  /** Throw `TypeError` if a referenced placeholder value is missing (default: false). */
  readonly strict?: boolean;
  /** Internal replacement for `#` inside an active `plural` branch. */
  readonly poundReplacement?: string;
}

/**
 * Single-pass lightweight ICU formatter supporting:
 * - `{name}` named interpolation (user values are never re-parsed as templates)
 * - `{count, plural, =0 {...} one {# item} other {# items}}`
 * - `{kind, select, a {...} other {...}}`
 */
export function formatMessage(
  template: string,
  locale: Locale,
  values: MessageValues = {},
  options: FormatMessageOptions = {},
): string {
  let out = '';
  let i = 0;

  while (i < template.length) {
    const ch = template[i]!;

    if (ch === '#' && options.poundReplacement !== undefined) {
      out += options.poundReplacement;
      i += 1;
      continue;
    }

    if (ch !== '{') {
      out += ch;
      i += 1;
      continue;
    }

    // Find matching closing '}' respecting nested braces.
    let depth = 1;
    let j = i + 1;
    while (j < template.length && depth > 0) {
      if (template[j] === '{') depth += 1;
      else if (template[j] === '}') depth -= 1;
      j += 1;
    }

    if (depth !== 0) {
      // Unclosed brace: emit literally.
      out += template.slice(i);
      break;
    }

    const inner = template.slice(i + 1, j - 1);
    const trimmed = inner.trim();
    const icu = parseIcuExpression(inner);

    if (icu) {
      const rawVal = Object.hasOwn(values, icu.variable) ? values[icu.variable] : undefined;
      if (rawVal === undefined) {
        if (options.strict) throw new TypeError(`Missing message value: ${icu.variable}`);
        out += `{${inner}}`;
      } else if (icu.kind === 'plural') {
        const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
        const exactKey = Number.isFinite(num) ? `=${num}` : '';
        const category = Number.isFinite(num) ? getPluralRules(locale).select(num) : 'other';
        const branch = (exactKey && icu.options.get(exactKey))
          ?? icu.options.get(category)
          ?? icu.options.get('other')
          ?? '';
        const pound = Number.isFinite(num) ? formatNumberSimple(locale, num) : String(rawVal);
        out += formatMessage(branch, locale, values, { ...options, poundReplacement: pound });
      } else {
        const key = String(rawVal);
        const branch = icu.options.get(key) ?? icu.options.get('other') ?? '';
        out += formatMessage(branch, locale, values, options);
      }
      i = j;
      continue;
    }

    if (/^[a-zA-Z0-9_]+$/u.test(trimmed)) {
      if (!Object.hasOwn(values, trimmed) || values[trimmed] === undefined) {
        if (options.strict) throw new TypeError(`Missing message value: ${trimmed}`);
        out += `{${inner}}`;
      } else {
        out += String(values[trimmed]);
      }
      i = j;
      continue;
    }

    // Unknown brace expression (e.g. JS object literal `{ title: '{v0}' }`): emit literal '{' and continue scanning inside.
    out += '{';
    i += 1;
  }

  return out;
}

export interface Translator<TKeys extends string = string> {
  (key: TKeys, values?: MessageValues): string;
  readonly locale: Locale;
  has(key: TKeys): boolean;
  raw(key: TKeys): string | undefined;
}

export interface CreateTranslatorOptions {
  readonly fallbackLocale?: Locale;
  readonly strict?: boolean;
}

/**
 * Create a `next-intl`-style scoped translator factory from per-locale nested message trees.
 *
 * ```ts
 * const getT = createTranslator({ 'zh-CN': zhCN, en, ja });
 * const t = getT(locale, 'workbench');
 * t('activeSessions', { count: 2 });
 * ```
 */
export function createTranslator<const TPrimary extends MessageTree>(
  messagesByLocale: Readonly<Record<string, MessageTree>> & Readonly<{ 'zh-CN'?: TPrimary; en?: MessageTree }>,
  options: CreateTranslatorOptions = {},
) {
  const fallbackLocale = options.fallbackLocale ?? DEFAULT_LOCALE;
  const strict = options.strict ?? false;

  function resolveScoped<NS extends NamespaceKeyOf<TPrimary>>(
    locale: Locale | undefined,
    namespace: NS,
  ): Translator<NestedKeyOf<SubtreeAt<TPrimary, NS>>>;
  function resolveScoped(
    locale?: Locale,
  ): Translator<NestedKeyOf<TPrimary>>;
  function resolveScoped(
    locale?: Locale,
    namespace?: string,
  ): Translator<string> {
    const resolved = resolveLocale(locale, fallbackLocale);
    const chain = resolveLocaleChain(resolved, fallbackLocale);
    const prefix = namespace ? `${namespace}.` : '';

    const fn = ((key: string, values?: MessageValues): string => {
      const fullKey = `${prefix}${key}`;
      const hit = lookupMessage(messagesByLocale, chain, fullKey);
      if (!hit) return fullKey;
      return formatMessage(hit.template, hit.matchedLocale, values, { strict });
    }) as Translator<string>;

    Object.defineProperties(fn, {
      locale: { value: resolved, enumerable: true },
      has: {
        value: (key: string): boolean => lookupMessage(messagesByLocale, chain, `${prefix}${key}`) !== undefined,
        enumerable: true,
      },
      raw: {
        value: (key: string): string | undefined => lookupMessage(messagesByLocale, chain, `${prefix}${key}`)?.template,
        enumerable: true,
      },
    });

    return fn;
  }

  return resolveScoped;
}

export interface IntlFormatter {
  readonly locale: Locale;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  dateTime(value: number | Date, options?: Intl.DateTimeFormatOptions): string;
  relativeTime(value: number, unit: Intl.RelativeTimeFormatUnit, options?: Intl.RelativeTimeFormatOptions): string;
  list(items: Iterable<string>, options?: Intl.ListFormatOptions): string;
}

/** Native `Intl`-backed formatter aligned with `next-intl`'s `useFormatter()`. */
export function createFormatter(locale?: Locale): IntlFormatter {
  const resolved = resolveLocale(locale);
  return Object.freeze({
    locale: resolved,
    number(value: number, options?: Intl.NumberFormatOptions): string {
      return new Intl.NumberFormat(resolved, options).format(value);
    },
    dateTime(value: number | Date, options?: Intl.DateTimeFormatOptions): string {
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) return '-';
      return new Intl.DateTimeFormat(resolved, options).format(date);
    },
    relativeTime(
      value: number,
      unit: Intl.RelativeTimeFormatUnit,
      options?: Intl.RelativeTimeFormatOptions,
    ): string {
      return new Intl.RelativeTimeFormat(resolved, options).format(value, unit);
    },
    list(items: Iterable<string>, options?: Intl.ListFormatOptions): string {
      return new Intl.ListFormat(resolved, options).format([...items]);
    },
  });
}

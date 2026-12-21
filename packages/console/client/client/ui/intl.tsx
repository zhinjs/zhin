import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  ConsoleBuiltInLocale,
  ConsoleLocale,
} from '@zhin.js/console';

export type IntlMessageValue = string | number | boolean | Date;
export type IntlMessageValues = Readonly<Record<string, IntlMessageValue>>;

export interface IntlMessageTree {
  readonly [key: string]: string | IntlMessageTree;
}

export type IntlLocaleMessagesMap = Readonly<Record<string, IntlMessageTree>>;
export type IntlLocaleLoader = () => Promise<IntlMessageTree | { readonly default: IntlMessageTree }>;
export type IntlLocaleLoaderMap = Readonly<Record<string, IntlLocaleLoader>>;

export type IntlNestedKeyOf<T> = string extends keyof T
  ? string
  : T extends IntlMessageTree
    ? {
        [K in keyof T & string]: T[K] extends string
          ? K
          : T[K] extends IntlMessageTree
            ? `${K}.${IntlNestedKeyOf<T[K]>}`
            : never;
      }[keyof T & string]
    : string;

export type IntlNamespaceKeyOf<T> = T extends IntlMessageTree
  ? {
      [K in keyof T & string]: T[K] extends IntlMessageTree
        ? K | `${K}.${IntlNamespaceKeyOf<T[K]>}`
        : never;
    }[keyof T & string]
  : string;

export type IntlSubtreeAt<T, NS extends string> = NS extends `${infer Head}.${infer Tail}`
  ? Head extends keyof T
    ? IntlSubtreeAt<T[Head], Tail>
    : IntlMessageTree
  : NS extends keyof T
    ? T[NS] extends IntlMessageTree
      ? T[NS]
      : IntlMessageTree
    : IntlMessageTree;

export interface IntlTranslator<TKeys extends string = string> {
  (key: TKeys, values?: IntlMessageValues): string;
  readonly locale: ConsoleLocale;
  has(key: TKeys): boolean;
  raw(key: TKeys): string | undefined;
}

export interface IntlFormatter {
  readonly locale: ConsoleLocale;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  dateTime(value: number | Date, options?: Intl.DateTimeFormatOptions): string;
  relativeTime(value: number, unit: Intl.RelativeTimeFormatUnit, options?: Intl.RelativeTimeFormatOptions): string;
  list(items: Iterable<string>, options?: Intl.ListFormatOptions): string;
}

export const DEFAULT_INTL_LOCALE: ConsoleBuiltInLocale = 'zh-CN';
export const INTL_BUILTIN_LOCALES: readonly ConsoleBuiltInLocale[] = Object.freeze([
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
] as const);

const BCP47_TAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/u;
const TRADITIONAL_CHINESE_REGIONS = new Set(['TW', 'HK', 'MO']);

export function canonicalizeLocale(value: unknown): ConsoleLocale | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replaceAll('_', '-');
  if (!trimmed || !BCP47_TAG_RE.test(trimmed)) return undefined;
  try {
    const canonical = Intl.getCanonicalLocales(trimmed)[0];
    if (!canonical) return undefined;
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

export function resolveLocaleChain(
  locale: ConsoleLocale | undefined,
  fallbackLocale: ConsoleLocale = DEFAULT_INTL_LOCALE,
): readonly ConsoleLocale[] {
  const chain: ConsoleLocale[] = [];
  const pushUnique = (tag: string | undefined): void => {
    if (!tag || chain.includes(tag)) return;
    chain.push(tag);
  };

  const primary = canonicalizeLocale(locale) ?? canonicalizeLocale(fallbackLocale) ?? DEFAULT_INTL_LOCALE;
  pushUnique(primary);

  const parts = primary.split('-');
  const lang = parts[0]?.toLowerCase() ?? '';
  const region = parts[parts.length - 1]?.toUpperCase() ?? '';

  if (lang === 'zh') {
    if (TRADITIONAL_CHINESE_REGIONS.has(region)) pushUnique('zh-TW');
    pushUnique('zh-CN');
  } else if (parts.length > 1) {
    pushUnique(lang);
  }

  pushUnique(canonicalizeLocale(fallbackLocale) ?? DEFAULT_INTL_LOCALE);
  pushUnique('en');
  return Object.freeze(chain);
}

function getNestedValue(tree: IntlMessageTree | undefined, fullKey: string, segments: readonly string[]): string | undefined {
  if (!tree) return undefined;
  if (Object.hasOwn(tree, fullKey) && typeof tree[fullKey] === 'string') return tree[fullKey];
  let cursor: string | IntlMessageTree | undefined = tree;
  for (const segment of segments) {
    if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, segment)) return undefined;
    cursor = cursor[segment];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

const PLURAL_CACHE = new Map<string, Intl.PluralRules>();
const NUMBER_CACHE = new Map<string, Intl.NumberFormat>();

function getPluralRules(locale: string): Intl.PluralRules {
  let rules = PLURAL_CACHE.get(locale);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(locale);
    } catch {
      rules = new Intl.PluralRules('en');
    }
    PLURAL_CACHE.set(locale, rules);
  }
  return rules;
}

function formatNumberSimple(locale: string, value: number): string {
  let fmt = NUMBER_CACHE.get(locale);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(locale);
    } catch {
      fmt = new Intl.NumberFormat('en');
    }
    NUMBER_CACHE.set(locale, fmt);
  }
  return fmt.format(value);
}

function parseIcuExpression(expr: string): Readonly<{
  variable: string;
  kind: 'plural' | 'select';
  options: ReadonlyMap<string, string>;
}> | undefined {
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

    pos += 1;
    const valStart = pos;
    let depth = 1;
    while (pos < body.length && depth > 0) {
      if (body[pos] === '{') depth += 1;
      else if (body[pos] === '}') depth -= 1;
      pos += 1;
    }
    if (depth !== 0) return undefined;
    options.set(optionKey, body.slice(valStart, pos - 1));
  }

  return { variable, kind, options };
}

export function formatMessage(
  template: string,
  locale: ConsoleLocale,
  values: IntlMessageValues = {},
  poundReplacement?: string,
): string {
  let out = '';
  let i = 0;

  while (i < template.length) {
    const ch = template[i]!;
    if (ch === '#' && poundReplacement !== undefined) {
      out += poundReplacement;
      i += 1;
      continue;
    }
    if (ch !== '{') {
      out += ch;
      i += 1;
      continue;
    }
    let depth = 1;
    let j = i + 1;
    while (j < template.length && depth > 0) {
      if (template[j] === '{') depth += 1;
      else if (template[j] === '}') depth -= 1;
      j += 1;
    }
    if (depth !== 0) {
      out += template.slice(i);
      break;
    }

    const inner = template.slice(i + 1, j - 1);
    const trimmed = inner.trim();
    const icu = parseIcuExpression(inner);

    if (icu) {
      const rawVal = Object.hasOwn(values, icu.variable) ? values[icu.variable] : undefined;
      if (rawVal === undefined) {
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
        out += formatMessage(branch, locale, values, pound);
      } else {
        const branch = icu.options.get(String(rawVal)) ?? icu.options.get('other') ?? '';
        out += formatMessage(branch, locale, values);
      }
      i = j;
      continue;
    }

    if (/^[a-zA-Z0-9_]+$/u.test(trimmed)) {
      if (Object.hasOwn(values, trimmed) && values[trimmed] !== undefined) {
        out += String(values[trimmed]);
      } else {
        out += `{${inner}}`;
      }
      i = j;
      continue;
    }

    out += `{${inner}}`;
    i = j;
  }

  return out;
}

export function createTranslator<const TPrimary extends IntlMessageTree>(
  messagesByLocale: IntlLocaleMessagesMap & Readonly<{ 'zh-CN'?: TPrimary; en?: IntlMessageTree }>,
  fallbackLocale: ConsoleLocale = DEFAULT_INTL_LOCALE,
) {
  function resolveScoped<NS extends IntlNamespaceKeyOf<TPrimary>>(
    locale: ConsoleLocale | undefined,
    namespace: NS,
  ): IntlTranslator<IntlNestedKeyOf<IntlSubtreeAt<TPrimary, NS>>>;
  function resolveScoped(
    locale?: ConsoleLocale,
  ): IntlTranslator<IntlNestedKeyOf<TPrimary>>;
  function resolveScoped(
    locale?: ConsoleLocale,
    namespace?: string,
  ): IntlTranslator<string> {
    const resolved = canonicalizeLocale(locale) ?? fallbackLocale;
    const chain = resolveLocaleChain(resolved, fallbackLocale);
    const prefix = namespace ? `${namespace}.` : '';

    const lookup = (fullKey: string): Readonly<{ template: string; matchedLocale: ConsoleLocale }> | undefined => {
      const segments = fullKey.split('.').filter(Boolean);
      for (const loc of chain) {
        const tree = Object.hasOwn(messagesByLocale, loc) ? messagesByLocale[loc] : undefined;
        const hit = getNestedValue(tree, fullKey, segments);
        if (hit !== undefined) return { template: hit, matchedLocale: loc };
      }
      return undefined;
    };

    const fn = ((key: string, values?: IntlMessageValues): string => {
      const fullKey = `${prefix}${key}`;
      const hit = lookup(fullKey);
      return hit ? formatMessage(hit.template, hit.matchedLocale, values) : formatMessage(fullKey, resolved, values);
    }) as IntlTranslator<string>;

    Object.defineProperties(fn, {
      locale: { value: resolved, enumerable: true },
      has: { value: (key: string) => lookup(`${prefix}${key}`) !== undefined, enumerable: true },
      raw: { value: (key: string) => lookup(`${prefix}${key}`)?.template, enumerable: true },
    });

    return fn;
  }

  return resolveScoped;
}

export function createFormatter(locale?: ConsoleLocale): IntlFormatter {
  const resolved = canonicalizeLocale(locale) ?? DEFAULT_INTL_LOCALE;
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

/** Detect the active Console BCP-47 locale from `<html lang>` or browser preferences. */
export function detectDocumentLocale(): ConsoleLocale {
  const htmlLang = typeof document !== 'undefined' ? document.documentElement.lang : '';
  const fromHtml = canonicalizeLocale(htmlLang);
  if (fromHtml) return fromHtml;
  if (typeof navigator !== 'undefined') {
    const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const candidate of candidates) {
      const parsed = canonicalizeLocale(candidate);
      if (parsed) return parsed;
    }
  }
  return DEFAULT_INTL_LOCALE;
}

function subscribeDocumentLocale(onChange: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  return () => observer.disconnect();
}

interface IntlContextValue {
  readonly locale?: ConsoleLocale;
  readonly messages?: IntlLocaleMessagesMap;
  readonly fallbackLocale: ConsoleLocale;
}

const IntlContext = createContext<IntlContextValue>({
  fallbackLocale: DEFAULT_INTL_LOCALE,
});

export interface IntlProviderProps {
  readonly locale?: ConsoleLocale;
  readonly messages?: IntlLocaleMessagesMap;
  readonly fallbackLocale?: ConsoleLocale;
  readonly children: ReactNode;
}

/** Provides shared locale and message trees to descendant Console views (`next-intl`-style). */
export function IntlProvider({
  locale,
  messages,
  fallbackLocale = DEFAULT_INTL_LOCALE,
  children,
}: IntlProviderProps) {
  const value = useMemo<IntlContextValue>(() => ({
    locale,
    messages,
    fallbackLocale,
  }), [locale, messages, fallbackLocale]);

  return <IntlContext.Provider value={value}>{children}</IntlContext.Provider>;
}

/** Reactive current BCP-47 locale (prefers `<IntlProvider>`, else `<html lang>`, else browser). */
export function useCurrentLocale(): ConsoleLocale {
  const ctx = useContext(IntlContext);
  const docLocale = useSyncExternalStore(
    subscribeDocumentLocale,
    detectDocumentLocale,
    () => DEFAULT_INTL_LOCALE,
  );
  return canonicalizeLocale(ctx.locale) ?? docLocale;
}

/** Native `Intl`-backed formatter bound to the current Console locale. */
export function useFormatter(): IntlFormatter {
  const locale = useCurrentLocale();
  return useMemo(() => createFormatter(locale), [locale]);
}

function isLoaderMap(input: IntlLocaleMessagesMap | IntlLocaleLoaderMap): input is IntlLocaleLoaderMap {
  for (const val of Object.values(input)) {
    return typeof val === 'function';
  }
  return false;
}

/**
 * `next-intl`-style React hook supporting:
 * 1. Messages from `<IntlProvider>`: `useTranslations('workbench')`
 * 2. Static per-locale maps: `useTranslations('workbench', { 'zh-CN': zhCN, en, ja })`
 * 3. Lazy per-locale JSON loaders: `useTranslations('workbench', { 'zh-CN': () => import('./locales/zh-CN.json'), ... })`
 */
export function useTranslations<const TPrimary extends IntlMessageTree = IntlMessageTree>(
  namespace?: string,
  source?: IntlLocaleMessagesMap | IntlLocaleLoaderMap,
  fallbackLocale?: ConsoleLocale,
): IntlTranslator<IntlNestedKeyOf<TPrimary>> {
  const ctx = useContext(IntlContext);
  const locale = useCurrentLocale();
  const effectiveFallback = fallbackLocale ?? ctx.fallbackLocale ?? DEFAULT_INTL_LOCALE;
  const [loadedMap, setLoadedMap] = useState<Record<string, IntlMessageTree>>({});

  useEffect(() => {
    if (!source || !isLoaderMap(source)) return;
    let cancelled = false;
    const chain = resolveLocaleChain(locale, effectiveFallback);
    const needed = chain.filter((loc) => typeof source[loc] === 'function' && !Object.hasOwn(loadedMap, loc));
    if (needed.length === 0) return;

    void Promise.all(
      needed.map(async (loc) => {
        const loader = source[loc];
        if (!loader) return undefined;
        try {
          const mod = await loader();
          const tree = ('default' in mod && mod.default && typeof mod.default === 'object')
            ? (mod.default as IntlMessageTree)
            : (mod as IntlMessageTree);
          return [loc, tree] as const;
        } catch {
          return undefined;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      const updates: Record<string, IntlMessageTree> = {};
      for (const entry of entries) {
        if (entry) updates[entry[0]] = entry[1];
      }
      if (Object.keys(updates).length > 0) {
        setLoadedMap((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [effectiveFallback, loadedMap, locale, source]);

  return useMemo(() => {
    const merged: Record<string, IntlMessageTree> = {
      ...(ctx.messages ?? {}),
      ...(source && !isLoaderMap(source) ? source : {}),
      ...loadedMap,
    };
    const factory = createTranslator(merged, effectiveFallback);
    return (namespace ? factory(locale, namespace as never) : factory(locale)) as IntlTranslator<IntlNestedKeyOf<TPrimary>>;
  }, [ctx.messages, effectiveFallback, loadedMap, locale, namespace, source]);
}

/** `HH:mm` in local timezone. */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

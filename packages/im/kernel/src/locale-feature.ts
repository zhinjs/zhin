import { join, sep } from 'node:path';
import { warn } from '@zhin.js/logger';
import {
  canonicalizeLocale,
  DEFAULT_LOCALE,
  formatMessage,
  lookupMessage,
  resolveLocaleChain,
  type Locale,
  type MessageTree,
  type MessageValues,
  type Translator,
} from './i18n-core.js';
import { projectLocale } from './i18n.js';
import { featureId, type PluginId } from './identity.js';
import type { CapabilitySlot } from './capability.js';
import type { RuntimeSnapshot } from './snapshot.js';
import {
  defineFeatureProvider,
  type DiscoveredSource,
  type DiscoveryContext,
  type LoadContext,
  type SourceConvention,
} from './feature/provider.js';

/** Built-in Feature ID for plugin-scoped `locales/<locale>.json` catalogs. */
export const localeFeatureId = featureId('zhin.locale');

const localeBrand = 'zhin.locale/1' as const;

export interface LocaleCatalogDefinition {
  readonly brand: typeof localeBrand;
  readonly locale: Locale;
  readonly messages: MessageTree;
}

function isPlainMessageTree(value: unknown, depth = 0): value is MessageTree {
  if (depth > 16 || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const entry of Object.values(value as Record<string, unknown>)) {
    if (typeof entry === 'string') continue;
    if (!isPlainMessageTree(entry, depth + 1)) return false;
  }
  return true;
}

/**
 * Keep only the string leaves of an arbitrary JSON value as a message tree. Files under a
 * plugin's `locales/` used to be inert, so a value this loader can't use (numbers, arrays,
 * `null`, i18next-style plural arrays…) is dropped and reported instead of failing the
 * whole generation.
 */
function sanitizeMessageTree(
  value: unknown,
  path: string,
  dropped: string[],
  depth = 0,
): MessageTree {
  const out: Record<string, string | MessageTree> = {};
  if (depth > 16 || !value || typeof value !== 'object' || Array.isArray(value)) {
    dropped.push(path || '<root>');
    return out;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const entryPath = path ? `${path}.${key}` : key;
    if (typeof entry === 'string') {
      out[key] = entry;
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry) && depth < 16) {
      out[key] = sanitizeMessageTree(entry, entryPath, dropped, depth + 1);
    } else {
      dropped.push(entryPath);
    }
  }
  return out;
}

function deepFreezeMessageTree(tree: MessageTree): MessageTree {
  const out: Record<string, string | MessageTree> = {};
  for (const [key, value] of Object.entries(tree)) {
    out[key] = typeof value === 'string' ? value : deepFreezeMessageTree(value);
  }
  return Object.freeze(out);
}

function deepMergeMessageTree(base: Record<string, string | MessageTree>, overlay: MessageTree): void {
  for (const [key, value] of Object.entries(overlay)) {
    if (typeof value === 'string') {
      base[key] = value;
      continue;
    }
    const existing = base[key];
    if (existing && typeof existing === 'object') {
      const next: Record<string, string | MessageTree> = { ...existing };
      deepMergeMessageTree(next, value);
      base[key] = next;
    } else {
      const next: Record<string, string | MessageTree> = {};
      deepMergeMessageTree(next, value);
      base[key] = next;
    }
  }
}

/** Define a locale message catalog for programmatic registration via `context.addLocale(...)`. */
export function defineLocale(locale: Locale, messages: MessageTree): LocaleCatalogDefinition {
  const canonical = canonicalizeLocale(locale);
  if (!canonical) throw new TypeError(`Invalid BCP-47 locale tag: ${String(locale)}`);
  if (!isPlainMessageTree(messages)) {
    throw new TypeError(`Locale catalog for ${canonical} must be a plain nested object of strings`);
  }
  return Object.freeze({
    brand: localeBrand,
    locale: canonical,
    messages: deepFreezeMessageTree(messages),
  });
}

function isLocaleCatalogDefinition(value: unknown): value is LocaleCatalogDefinition {
  return Boolean(
    value &&
    typeof value === 'object' &&
    (value as { brand?: unknown }).brand === localeBrand &&
    typeof (value as { locale?: unknown }).locale === 'string' &&
    isPlainMessageTree((value as { messages?: unknown }).messages),
  );
}

function isCanonicalFileName(name: string): boolean {
  const tag = name.slice(0, -'.json'.length);
  return canonicalizeLocale(tag) === tag;
}

async function discoverLocaleDir(
  context: DiscoveryContext,
  directory: string,
): Promise<readonly DiscoveredSource[]> {
  let entries;
  try {
    entries = await context.host.list(directory);
  } catch {
    return [];
  }
  const found: DiscoveredSource[] = [];
  const sorted = [...entries]
    .filter((entry) => entry.kind === 'file' && entry.name.endsWith('.json'))
    // A file named with the canonical tag (`zh-CN.json`) wins over a variant spelling (`zh_CN.json`).
    .sort((left, right) => Number(!isCanonicalFileName(left.name)) - Number(!isCanonicalFileName(right.name))
      || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const seen = new Map<string, string>();
  for (const entry of sorted) {
    const rawTag = entry.name.slice(0, -'.json'.length);
    const canonical = canonicalizeLocale(rawTag);
    if (!canonical) continue;
    const localName = canonical.toLowerCase();
    const previous = seen.get(localName);
    if (previous) {
      // `zh_CN.json` next to `zh-CN.json`: keep the first, don't fail the generation.
      warn(`Skipped locale file ${join(directory, entry.name)}: ${previous} already provides ${canonical}`);
      continue;
    }
    seen.set(localName, entry.name);
    found.push(Object.freeze({
      localName,
      source: join(directory, entry.name),
      target: 'server' as const,
    }));
  }
  return found;
}

/**
 * Discovers `<packageRoot>/locales/<locale>.json` (primary convention).
 * Falls back to `lib/locales` (installed packages) or `src/locales` (workspace packages)
 * when a package does not have a top-level `locales/` directory.
 */
const localesDirectoryConvention: SourceConvention = Object.freeze({
  id: 'locales-directory',
  async *discover(context: DiscoveryContext) {
    const primary = await discoverLocaleDir(context, join(context.packageRoot, 'locales'));
    if (primary.length > 0) {
      yield* primary;
      return;
    }
    const inNodeModules = context.packageRoot.split(sep).includes('node_modules');
    const fallbackDirs = inNodeModules ? ['lib/locales', 'src/locales'] : ['src/locales', 'lib/locales'];
    for (const rel of fallbackDirs) {
      const found = await discoverLocaleDir(context, join(context.packageRoot, rel));
      if (found.length > 0) {
        yield* found;
        return;
      }
    }
  },
  async load(source: DiscoveredSource, context: LoadContext) {
    const raw = await context.host.readText(source.source);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      // A broken catalog must not stop the generation: skip it and say why.
      warn(`Skipped locale file ${source.source}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
      return defineLocale(source.localName, {});
    }
    const dropped: string[] = [];
    const messages = sanitizeMessageTree(parsed, '', dropped);
    if (dropped.length > 0) {
      const shown = dropped.slice(0, 5).join(', ');
      const more = dropped.length > 5 ? ` and ${dropped.length - 5} more` : '';
      warn(`Locale file ${source.source}: ignored non-string entries ${shown}${more}`);
    }
    return defineLocale(source.localName, messages);
  },
});

const localeIndexBrand = Symbol('zhin.locale-index/1');

/**
 * Generation-scoped index of all plugin locale catalogs with proximity resolution:
 * `current plugin → parent plugin → … → root plugin`.
 */
export class LocaleIndex {
  readonly [localeIndexBrand] = true;
  readonly #byOwner: ReadonlyMap<PluginId, Readonly<Record<string, MessageTree>>>;
  readonly #snapshot: RuntimeSnapshot;
  readonly #fallbackLocale: Locale;

  constructor(
    slots: readonly Readonly<CapabilitySlot<LocaleCatalogDefinition>>[],
    snapshot: RuntimeSnapshot,
  ) {
    this.#snapshot = snapshot;
    this.#fallbackLocale = projectLocale(snapshot) ?? DEFAULT_LOCALE;
    const mutable = new Map<PluginId, Record<string, MessageTree>>();
    // Setup catalogs (`addLocale`) merge first so `locales/` files win on the same key, whatever
    // order the generation preparer inserted the slots in (topology transactions add setup slots last).
    const ordered = [...slots.filter((slot) => slot.origin === 'setup'), ...slots.filter((slot) => slot.origin !== 'setup')];
    for (const slot of ordered) {
      const def = slot.definition;
      let ownerMap = mutable.get(slot.owner);
      if (!ownerMap) {
        ownerMap = Object.create(null) as Record<string, MessageTree>;
        mutable.set(slot.owner, ownerMap);
      }
      const existing = ownerMap[def.locale];
      if (existing) {
        const merged: Record<string, string | MessageTree> = {};
        deepMergeMessageTree(merged, existing);
        deepMergeMessageTree(merged, def.messages);
        ownerMap[def.locale] = deepFreezeMessageTree(merged);
      } else {
        ownerMap[def.locale] = def.messages;
      }
    }
    const frozen = new Map<PluginId, Readonly<Record<string, MessageTree>>>();
    for (const [owner, map] of mutable) {
      frozen.set(owner, Object.freeze(map));
    }
    this.#byOwner = frozen;
  }

  /** Proximity chain from `ownerId` up through parent plugins to `snapshot.root`. */
  ownerChain(ownerId: PluginId): readonly PluginId[] {
    const chain: PluginId[] = [];
    const seen = new Set<PluginId>();
    let current: PluginId | undefined = ownerId;
    while (current && !seen.has(current)) {
      seen.add(current);
      chain.push(current);
      current = this.#snapshot.tree.get(current)?.parent;
    }
    if (!seen.has(this.#snapshot.root)) {
      chain.push(this.#snapshot.root);
    }
    return Object.freeze(chain);
  }

  /**
   * Build a `Translator` bound to `(ownerId, locale, namespace?)` using proximity resolution:
   * checks `ownerId` first, then walks up parent plugins to root; within each owner,
   * follows `resolveLocaleChain(locale, projectLocale)`.
   */
  translator(ownerId: PluginId, locale?: Locale, namespace?: string): Translator {
    const resolved = canonicalizeLocale(locale) ?? this.#fallbackLocale;
    const localeChain = resolveLocaleChain(resolved, this.#fallbackLocale);
    const owners = this.ownerChain(ownerId);
    const prefix = namespace ? `${namespace}.` : '';

    const lookup = (fullKey: string): Readonly<{ template: string; matchedLocale: Locale }> | undefined => {
      for (const owner of owners) {
        const catalogs = this.#byOwner.get(owner);
        if (!catalogs) continue;
        const hit = lookupMessage(catalogs, localeChain, fullKey);
        if (hit !== undefined) return hit;
      }
      return undefined;
    };

    const fn = ((key: string, values?: MessageValues): string => {
      const fullKey = `${prefix}${key}`;
      const hit = lookup(fullKey);
      return hit
        ? formatMessage(hit.template, hit.matchedLocale, values)
        : formatMessage(fullKey, resolved, values);
    }) as Translator;

    Object.defineProperties(fn, {
      locale: { value: resolved, enumerable: true },
      has: { value: (key: string) => lookup(`${prefix}${key}`) !== undefined, enumerable: true },
      raw: { value: (key: string) => lookup(`${prefix}${key}`)?.template, enumerable: true },
    });

    return fn;
  }

  /**
   * Merged message tree for `ownerId` and `locale` (root overridden by parent overridden by current).
   * Useful for Console / browser projection.
   */
  messagesFor(ownerId: PluginId, locale?: Locale): MessageTree {
    const resolved = canonicalizeLocale(locale) ?? this.#fallbackLocale;
    const localeChain = resolveLocaleChain(resolved, this.#fallbackLocale);
    const owners = [...this.ownerChain(ownerId)].reverse(); // root -> ... -> parent -> current
    const merged: Record<string, string | MessageTree> = {};
    for (const owner of owners) {
      const catalogs = this.#byOwner.get(owner);
      if (!catalogs) continue;
      // Apply fallback locales first, then more specific locales on top
      for (let i = localeChain.length - 1; i >= 0; i -= 1) {
        const tree = catalogs[localeChain[i]!];
        if (tree) deepMergeMessageTree(merged, tree);
      }
    }
    return deepFreezeMessageTree(merged);
  }

  /** All canonical locales registered along `ownerChain(ownerId)` (or across all plugins if omitted). */
  listLocales(ownerId?: PluginId): readonly Locale[] {
    const locales = new Set<Locale>();
    if (ownerId) {
      for (const owner of this.ownerChain(ownerId)) {
        const catalogs = this.#byOwner.get(owner);
        if (!catalogs) continue;
        for (const loc of Object.keys(catalogs)) locales.add(loc);
      }
    } else {
      for (const catalogs of this.#byOwner.values()) {
        for (const loc of Object.keys(catalogs)) locales.add(loc);
      }
    }
    return Object.freeze([...locales].sort());
  }
}

export function isLocaleIndex(value: unknown): value is LocaleIndex {
  return Boolean(value && typeof value === 'object' && localeIndexBrand in value);
}

export function getLocaleIndex(snapshot: RuntimeSnapshot): LocaleIndex | undefined {
  const candidate = snapshot.projections.get(localeFeatureId);
  return isLocaleIndex(candidate) ? candidate : undefined;
}

/**
 * Built-in Locale Feature Provider (on par with `commandFeature`).
 * Auto-mounted by `@zhin.js/runtime` for every plugin in the tree.
 */
export const localeFeature = defineFeatureProvider<LocaleCatalogDefinition, LocaleIndex>({
  protocol: 1,
  id: localeFeatureId,
  authoring: {
    conventions: [localesDirectoryConvention],
    setupMethod: 'addLocale',
    normalizeSetupArgs(...args: unknown[]): unknown {
      if (args.length === 1 && (isLocaleCatalogDefinition(args[0]) || isPlainMessageTree(args[0]))) {
        return args[0];
      }
      throw new TypeError('addLocale expects (locale, messages)');
    },
    validate(value, context) {
      if (isLocaleCatalogDefinition(value)) return value;
      if (isPlainMessageTree(value)) return defineLocale(context.localName, value);
      throw new TypeError(
        `Invalid locale catalog at ${context.source}: expected a plain object of translation strings`,
      );
    },
  },
  runtime: {
    project(slots, context) {
      return {
        value: new LocaleIndex(slots, context.snapshot),
      };
    },
  },
});

/** Empty fallback translator when no `LocaleIndex` projection is mounted (e.g. isolated unit tests). */
export function createFallbackTranslator(locale?: Locale, namespace?: string): Translator {
  const resolved = canonicalizeLocale(locale) ?? DEFAULT_LOCALE;
  const prefix = namespace ? `${namespace}.` : '';
  const fn = ((key: string, values?: MessageValues): string =>
    formatMessage(`${prefix}${key}`, resolved, values)) as Translator;
  Object.defineProperties(fn, {
    locale: { value: resolved, enumerable: true },
    has: { value: () => false, enumerable: true },
    raw: { value: () => undefined, enumerable: true },
  });
  return fn;
}

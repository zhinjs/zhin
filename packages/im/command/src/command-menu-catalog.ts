import {
  PLUGIN_CATEGORY_LABELS,
  normalizePluginCategory,
  type Locale,
  type PluginCategory,
  type PluginId,
  type PluginNodeSnapshot,
  type RuntimeSnapshot,
} from '@zhin.js/kernel';

/** What group members look for first; plugins without a category come last. */
const CATEGORY_ORDER: readonly PluginCategory[] = [
  'game', 'entertainment', 'community', 'information', 'utility', 'ai', 'moderation', 'admin', 'service', 'adapter',
];

const HAN = /\p{Script=Han}/u;

function pluginCategory(node: PluginNodeSnapshot): PluginCategory | undefined {
  return normalizePluginCategory(node.metadata?.category);
}

/** The category heading a plugin is listed under, in the reader's language. */
export function pluginCategoryLabel(node: PluginNodeSnapshot, locale: Locale): string | undefined {
  const category = pluginCategory(node);
  return category && (PLUGIN_CATEGORY_LABELS[category][locale] ?? PLUGIN_CATEGORY_LABELS[category].en);
}

/** The name people call a plugin by; the instance key only when it has none. */
export function pluginLabel(node: PluginNodeSnapshot, locale: Locale): string {
  return node.metadata?.displayNameI18n?.[locale] ?? node.metadata?.displayName ?? node.instanceKey;
}

/** Stable: plugins of one category stay in the project's own order. */
export function sortByCategory(nodes: readonly PluginNodeSnapshot[]): readonly PluginNodeSnapshot[] {
  const rank = (node: PluginNodeSnapshot) => {
    const category = pluginCategory(node);
    return category ? CATEGORY_ORDER.indexOf(category) : CATEGORY_ORDER.length;
  };
  return [...nodes].sort((left, right) => rank(left) - rank(right));
}

/** A command as a message to send: optional parts left out, required ones shown as `…`. */
export interface MenuPhrase {
  readonly text: string;
  readonly needsInput: boolean;
  /** Not for everybody: it has a permit, or its author keeps it to the plugin's own page. */
  readonly secondary: boolean;
}

/** The few phrases that best show what a plugin does: the reader's language, no input, open to all. */
export function pickPhrases(phrases: readonly MenuPhrase[], locale: Locale, limit: number): readonly string[] {
  const readable = locale === 'zh-CN' ? phrases.filter(phrase => HAN.test(phrase.text)) : phrases;
  const own = readable.length > 0 ? readable : phrases;
  const primary = own.filter(phrase => !phrase.secondary);
  return [...primary.length > 0 ? primary : own]
    .sort((left, right) => Number(left.needsInput) - Number(right.needsInput))
    .slice(0, limit).map(phrase => phrase.text);
}

export type MenuTarget =
  | { readonly kind: 'plugin'; readonly id: PluginId; readonly key: string }
  | { readonly kind: 'category'; readonly category: PluginCategory };

/**
 * What `菜单 <name>` means: an instance path (`games.rps`), a plugin's name in any language, or a
 * category (`游戏`, also inside a longer word: `小游戏`). Names decide before partial matches.
 */
export function resolveMenuTarget(name: string, snapshot: RuntimeSnapshot, listed: ReadonlySet<PluginId>): MenuTarget | undefined {
  const root = snapshot.root;
  const byKey = `${root}/${name.split('.').join('/')}` as PluginId;
  if (snapshot.tree.has(byKey)) return { kind: 'plugin', id: byKey, key: name };

  const wanted = normalizeName(name);
  if (!wanted) return undefined;
  const plugins = [...snapshot.tree.values()].filter(node => node.id !== root && listed.has(node.id)).map(node => {
    const labels = [node.metadata?.displayName, ...Object.values(node.metadata?.displayNameI18n ?? {})].filter(label => label !== undefined);
    // `名字 (instance)` is how the menu writes two instances of one plugin.
    return { id: node.id, instance: normalizeName(node.instanceKey), names: labels.flatMap(label => [label, `${label} (${node.instanceKey})`]).map(normalizeName) };
  });
  const plugin = (matches: (entry: typeof plugins[number]) => boolean): MenuTarget | undefined => {
    const found = plugins.find(matches);
    return found && { kind: 'plugin', id: found.id, key: found.id.slice(root.length + 1).split('/').join('.') };
  };
  const categories = new Set(snapshot.tree.get(root)?.children
    .filter(id => listed.has(id))
    .map(id => pluginCategory(snapshot.tree.get(id)!))
    .filter((category): category is PluginCategory => category !== undefined));
  const category = (matches: (candidate: string) => boolean): MenuTarget | undefined => {
    const found = CATEGORY_ORDER.find(entry => categories.has(entry)
      && Object.values(PLUGIN_CATEGORY_LABELS[entry]).some(label => !!label && matches(normalizeName(label))));
    return found && { kind: 'category', category: found };
  };
  return plugin(entry => entry.names.includes(wanted))
    // Before instance keys: `menu Games` is the category, `menu games` an instance of that name.
    ?? category(candidate => candidate === wanted)
    ?? plugin(entry => entry.instance === wanted)
    // Part of a Chinese name is a word of its own; part of a Latin one can be anything (`me` in `Games`).
    ?? (wanted.length < 2 || !HAN.test(wanted) ? undefined
      : category(candidate => HAN.test(candidate) && (wanted.includes(candidate) || candidate.includes(wanted)))
        ?? plugin(entry => entry.names.some(candidate => candidate.includes(wanted))));
}

function normalizeName(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s_-]+/gu, '');
}

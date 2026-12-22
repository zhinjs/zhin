import type {
  AccessSnapshot,
  ConsoleLayoutSlots,
  ConsoleRouteResolution,
  ConsoleTopology,
  LayoutManifest,
  LayoutSlot,
  NavNode,
  PageManifest,
} from '@zhin.js/console/plugin';
import type { FeatureId, PluginId, RuntimeSnapshot } from '@zhin.js/kernel';
import { isLayoutIndex, layoutFeatureId, type LayoutIndex } from '@zhin.js/console/feature/layout';
import { isPageIndex, pageFeatureId, type PageIndex } from '@zhin.js/console/feature/page';
import { allowsPage, createAccessIndex } from './access.js';
import { buildNavigation } from './navigation.js';

export type RouteMatch =
  | { readonly status: 'found'; readonly page: Readonly<PageManifest> }
  | { readonly status: 'forbidden'; readonly page: Readonly<PageManifest> }
  | { readonly status: 'missing' };

export class ConsoleCatalog {
  readonly generation: number;
  readonly #snapshot: RuntimeSnapshot;
  readonly #pages?: PageIndex;
  readonly #layouts?: LayoutIndex;
  readonly #access: ReturnType<typeof createAccessIndex>;
  readonly #active: () => boolean;

  constructor(
    snapshot: RuntimeSnapshot,
    access: AccessSnapshot,
    active: () => boolean = () => true,
  ) {
    this.generation = snapshot.generation;
    this.#snapshot = snapshot;
    this.#pages = projection(snapshot, pageFeatureId, isPageIndex);
    this.#layouts = projection(snapshot, layoutFeatureId, isLayoutIndex);
    this.#access = createAccessIndex(access);
    this.#active = active;
  }

  pages(): readonly Readonly<PageManifest>[] {
    this.#assertActive();
    return Object.freeze((this.#pages?.list() ?? []).filter((page) => allowsPage(page, this.#access)));
  }

  /**
   * Every Page owned by `owner`, unfiltered. For authorization decisions only (for example
   * plugin Console RPC bound to a Page); never return this list to a client.
   */
  pagesOwnedBy(owner: PluginId): readonly Readonly<PageManifest>[] {
    this.#assertActive();
    return this.#pages?.ownedBy(owner) ?? Object.freeze([]);
  }

  match(path: string): RouteMatch {
    this.#assertActive();
    const page = this.#pages?.route(path);
    if (!page) return Object.freeze({ status: 'missing' });
    return allowsPage(page, this.#access)
      ? Object.freeze({ status: 'found', page })
      : Object.freeze({ status: 'forbidden', page });
  }

  navigation(): readonly Readonly<NavNode>[] {
    this.#assertActive();
    return buildNavigation(this.#snapshot, this.pages());
  }

  /**
   * Return the complete Console view for this generation. Pages, navigation,
   * and layout resolution all retain the same snapshot through the caller's
   * ConsoleRuntime lease, including while a later generation is prepared.
   */
  topology(): Readonly<ConsoleTopology> {
    this.#assertActive();
    const pages = this.pages();
    return Object.freeze({
      generation: this.generation,
      pages,
      navigation: buildNavigation(this.#snapshot, pages),
      resolve: (path: string) => this.#resolveTopology(path),
    });
  }

  layouts(owner: PluginId, slot: LayoutSlot): readonly Readonly<LayoutManifest>[] {
    this.#assertActive();
    if (!this.#snapshot.tree.has(owner)) throw new Error(`Unknown Layout owner: ${owner}`);
    return this.#layouts?.chain(owner, slot) ?? Object.freeze([]);
  }

  fallback(owner: PluginId): string | undefined {
    this.#assertActive();
    if (!this.#snapshot.tree.has(owner)) throw new Error(`Unknown Page fallback owner: ${owner}`);
    let current: PluginId | undefined = owner;
    while (current) {
      const page = this.#pages?.ownedBy(current).find((candidate) => allowsPage(candidate, this.#access));
      if (page) return page.route;
      current = this.#snapshot.tree.get(current)?.parent;
    }
    return undefined;
  }

  #resolveTopology(path: string): Readonly<ConsoleRouteResolution> {
    const match = this.match(path);
    if (match.status !== 'found') return Object.freeze({ status: match.status });
    return Object.freeze({
      status: 'found',
      page: match.page,
      layouts: this.#nearestLayouts(match.page.owner as PluginId),
    });
  }

  #nearestLayouts(owner: PluginId): Readonly<ConsoleLayoutSlots> {
    const nav = this.#layouts?.resolve(owner, 'nav');
    const footer = this.#layouts?.resolve(owner, 'footer');
    return Object.freeze({
      ...(nav ? { nav } : {}),
      ...(footer ? { footer } : {}),
    });
  }

  #assertActive(): void {
    if (!this.#active()) throw new Error('Console catalog view scope has ended');
  }
}

// Match projections by their `$projection` brand, not prototype identity: the runtime
// imports feature packages with a per-generation query, so the PageIndex/LayoutIndex
// instances in the snapshot may come from a different module instance than ours.
function projection<T>(
  snapshot: RuntimeSnapshot,
  id: FeatureId,
  guard: (value: unknown) => value is T,
): T | undefined {
  const value = snapshot.projections.get(id);
  return guard(value) ? value : undefined;
}

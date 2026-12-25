import { normalizeSourcePath } from './source-path.js';
import {
  existsSync,
  lstatSync,
  readdirSync,
  statSync,
  watch as watchDirectory,
  type FSWatcher,
} from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  runWithPluginCollector,
  type CollectedCapabilityEntry,
  type Dispose,
} from '@zhin.js/kernel';
// Type-only: the index (and es-module-lexer's WebAssembly memory) loads on first use (#1250).
import type {
  ModuleDependencyIndex,
  ModuleDependencyAnalysis,
} from './module-dependency-index.js';
import type { ModuleRuntime, ModuleWatchRoot } from './module-runtime.js';
import {
  readModuleAmbientCapabilities,
  rememberModuleAmbientCapabilities,
} from './module-ambient-cache.js';
import { withToolPackageInstallHint } from './missing-tool-package.js';
import { isEditorTempFile } from './editor-temp-file.js';
import {
  ensureTypeScriptSpecifierRemap, publishPackageFileRevisions, publishRevisionablePackageRoots,
} from './typescript-specifier-remap.js';
import { randomUUID } from 'node:crypto';
import { getEsmCacheEvictor, type EsmCacheEvictor } from './esm-cache-evictor.js';

export interface NativeDevelopmentModuleRuntimeOptions {
  readonly projectRoot: string;
  readonly watch?: boolean;
  /**
   * When the import graph of loaded entries is analyzed (#1250 `prod-runs-dependency-index`).
   * `eager` analyzes every entry as it loads, so file watching can map a changed helper back to its
   * entries at once. `lazy` loads entries without analysis and without loading `es-module-lexer`;
   * the graph is built from the loaded entries the first time `prepareInvalidation()` runs (an
   * explicit reload under `--no-watch`) and kept up to date from then on; each later call also
   * analyzes any committed entry the graph does not know yet. An entry whose analysis fails is
   * reported as a `ZhinModuleRuntimeWarning` process warning (code `ZHIN_DEPENDENCY_ANALYSIS_FAILED`)
   * and makes `requiresProcessRestart()` answer true for every other importable source (not
   * Markdown or YAML) while it stays loaded.
   * Defaults to `eager` with `watch` and `lazy` without it.
   */
  readonly dependencyTracking?: 'eager' | 'lazy';
  /** Optional scoped loader used only when the active Node loader rejects TSX. */
  readonly tsxLoader?: TsxModuleLoader;
  /**
   * Evicts retired `zhin-generation` URLs from Node's ESM load cache after a
   * generation commits, so their module instances can be garbage collected.
   * Best effort: silently disabled when the runtime cannot reach the cache.
   * Defaults to on; `ZHIN_HMR_EVICT=0` turns it off. Pass an evictor to test.
   */
  readonly evictRetiredModules?: boolean | EsmCacheEvictor;
  /**
   * Whether to parse each loaded entry's static import graph with `es-module-lexer`
   * for HMR invalidation. Defaults to `true`; pass `false` in `--no-watch` production
   * mode to avoid initializing the 16 MB `es-module-lexer` WASM runtime.
   */
  readonly trackDependencies?: boolean;
}

/** Counters describing retired module eviction, for diagnostics and tests. */
export interface ModuleEvictionStats {
  readonly enabled: boolean;
  readonly evicted: number;
}

export interface TsxModuleLoader {
  load<T = unknown>(source: string, parentURL: string): Promise<T>;
  close?(): Promise<void>;
}

const ignoredDirectories = new Set([
  '.git', '.zhin', 'coverage', 'data', 'dist', 'lib', 'node_modules',
]);
const watchedExtensions = new Set([
  '.cjs', '.cts', '.js', '.json', '.jsx', '.md', '.mjs', '.mts',
  '.ts', '.tsx', '.yaml', '.yml',
]);
const capabilityRoots = new Set([
  'adapters', 'agents', 'commands', 'components', 'handlers', 'hooks', 'mcps', 'middlewares', 'pages', 'prompt-sections', 'schedules', 'skills', 'tools',
]);

const AOT_OUT_DIR = join('.zhin', 'dist');

function compiledExtensionFor(ext: string): string | undefined {
  switch (ext) {
    case '.ts':
    case '.tsx':
      return '.js';
    case '.mts':
      return '.mjs';
    case '.cts':
      return '.cjs';
    default:
      return undefined;
  }
}

function resolveAotCompiledSource(projectRoot: string, source: string): string | undefined {
  const rel = relative(projectRoot, source);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  const firstSegment = rel.split(sep)[0];
  if (firstSegment === 'node_modules' || firstSegment === '.zhin') return undefined;
  const ext = extname(source);
  const outExt = compiledExtensionFor(ext);
  if (!outExt) return undefined;
  const candidate = join(projectRoot, AOT_OUT_DIR, `${rel.slice(0, -ext.length)}${outExt}`);
  try {
    const srcStat = statSync(source);
    const outStat = statSync(candidate);
    if (outStat.isFile() && outStat.mtimeMs >= srcStat.mtimeMs) {
      return candidate;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Uses Node's native ESM/TypeScript loader with dependency-aware cache busting
 * and portable filesystem watch support.
 */
export class NativeDevelopmentModuleRuntime implements ModuleRuntime {
  readonly #projectRoot: string;
  readonly #watchEnabled: boolean;
  readonly #tsxLoader: TsxModuleLoader | undefined;
  /** Created on first use: by every load when tracking is eager, else by `prepareInvalidation()`. */
  #dependencies?: ModuleDependencyIndex;
  #dependenciesReady?: Promise<ModuleDependencyIndex>;
  /** Lazy tracking: the in-flight `prepareInvalidation()` pass that brings the graph up to date. */
  #graphReady?: Promise<void>;
  /**
   * Loaded entries whose import analysis failed. Their imports are unknown, so
   * a reload of any other source cannot be planned safely while one of them is loaded.
   */
  readonly #unanalyzedEntries = new Set<string>();
  readonly #eagerDependencies: boolean;
  readonly #watchers = new Set<PortableSourceWatcher>();
  #pendingDependencies?: Map<string, ModuleDependencyAnalysis>;
  #watchRoots: readonly string[];
  #revision = 0;
  readonly #entryRevisions = new Map<string, number>();
  #closed = false;
  readonly #evictionOption: boolean | EsmCacheEvictor;
  #evictor?: EsmCacheEvictor | null;
  #evicted = 0;
  /** Revision each entry was actually loaded at, by the committed generation. */
  readonly #committedRevisions = new Map<string, number>();
  #pendingRevisions?: Map<string, number>;
  /** Mounted local Plugin package roots whose package-name imports reload with the importer (#1250). */
  #revisionableRoots: readonly string[] = [];
  #rootsPublished?: Promise<void>;
  /**
   * Files of revisionable packages imported by package name, with the revision of their latest
   * change (#1250): the loader hook loads them at it, so unchanged packages keep one instance.
   */
  readonly #packageFileRevisions = new Map<string, number>();
  readonly #hookOwner = randomUUID();
  readonly #isRevisionable = (source: string): boolean => this.#revisionableRoots.some((root) => isWithinRoot(root, source));

  constructor(options: NativeDevelopmentModuleRuntimeOptions) {
    this.#projectRoot = normalizeSourcePath(options.projectRoot);
    this.#watchEnabled = options.watch ?? true;
    this.#eagerDependencies = (options.dependencyTracking ?? (this.#watchEnabled ? 'eager' : 'lazy')) === 'eager'
      && (options.trackDependencies ?? true);
    this.#tsxLoader = options.tsxLoader;
    this.#watchRoots = normalizeWatchRoots([this.#projectRoot]);
    this.#evictionOption = options.evictRetiredModules ?? process.env.ZHIN_HMR_EVICT !== '0';
    ensureTypeScriptSpecifierRemap();
  }

  async load<T = unknown>(source: string): Promise<T> {
    this.#assertOpen();
    const normalized = normalizeSourcePath(source);
    const aotCompiled = !this.#watchEnabled ? resolveAotCompiledSource(this.#projectRoot, normalized) : undefined;
    const loadPath = aotCompiled ?? normalized;
    if (!aotCompiled && isNativeTypeScriptSource(normalized)) assertNativeTypeScriptSupport();
    // Lazy tracking skips the analysis until an explicit reload first needs the graph.
    const dependencies = this.#eagerDependencies ? await this.#dependencyIndex() : this.#dependencies;
    let analysis = this.#pendingDependencies?.get(normalized);
    let analysisError: unknown;
    try {
      analysis ??= await dependencies?.analyze(normalized);
    } catch (error) {
      // Loading below is the authority for syntax errors.
      analysisError = error;
    }
    const url = pathToFileURL(loadPath);
    if (!this.#entryRevisions.has(normalized)) this.#entryRevisions.set(normalized, this.#revision);
    url.searchParams.set('zhin-generation', String(this.#entryRevisions.get(normalized)));
    let loaded: T;
    let ambientEntries: readonly CollectedCapabilityEntry[] = [];
    try {
      const collected = await runWithPluginCollector(() => import(url.href) as Promise<T>);
      loaded = collected.result;
      ambientEntries = collected.entries;
    } catch (error) {
      if (!loadPath.endsWith('.tsx') || !isUnsupportedTsxError(error) || !this.#tsxLoader) {
        throw withToolPackageInstallHint(error);
      }
      try {
        const collected = await runWithPluginCollector(() =>
          this.#tsxLoader!.load<T>(
            url.href,
            pathToFileURL(`${this.#projectRoot}${sep}`).href,
          ),
        );
        loaded = collected.result;
        ambientEntries = collected.entries;
      } catch (tsxError) {
        throw withToolPackageInstallHint(tsxError);
      }
    }
    rememberModuleAmbientCapabilities(loaded, ambientEntries);
    const revision = this.#entryRevisions.get(normalized) ?? this.#revision;
    if (analysisError !== undefined) this.#markUnanalyzed(normalized, analysisError);
    else if (analysis) this.#unanalyzedEntries.delete(normalized);
    if (this.#pendingDependencies) {
      if (analysis) this.#pendingDependencies.set(normalized, analysis);
      this.#pendingRevisions?.set(normalized, revision);
    } else {
      if (analysis) dependencies?.commit(normalized, analysis);
      this.#committedRevisions.set(normalized, revision);
    }
    return loaded;
  }

  getAmbientCapabilities(moduleNamespace: object): readonly CollectedCapabilityEntry[] | undefined {
    return readModuleAmbientCapabilities(moduleNamespace);
  }

  /**
   * Makes the dependency queries (`affectedSources`, `staleDependents`, `requiresProcessRestart`,
   * `invalidate`) complete before a reload. With lazy tracking the first call loads the index and
   * analyzes the committed entries as they are on disk now; later loads keep it current, and every
   * later call analyzes the committed entries still missing from the graph (an entry whose load began
   * before the index existed commits without analysis) and retries those whose analysis failed. A
   * failed call (the index could not load) is not cached.
   */
  prepareInvalidation(): Promise<void> {
    this.#assertOpen();
    if (this.#eagerDependencies) return Promise.resolve();
    // Every call reconciles, so an entry committed after an earlier pass took its snapshot (a load
    // that started before the index existed) still joins the graph; concurrent calls share a pass.
    this.#graphReady ??= this.#reconcileGraph().finally(() => { this.#graphReady = undefined; });
    return this.#graphReady;
  }

  /** Analyzes every committed entry the graph does not know yet, including earlier failures. */
  async #reconcileGraph(): Promise<void> {
    const index = await this.#dependencyIndex();
    const attempted = new Set<string>();
    for (;;) {
      const missing = [...this.#committedRevisions.keys()]
        .filter((entry) => !attempted.has(entry) && !index.hasEntry(entry));
      if (missing.length === 0) break;
      for (const entry of missing) {
        attempted.add(entry);
        let analysis: ModuleDependencyAnalysis;
        try {
          analysis = await index.analyze(entry);
        } catch (error) {
          if (this.#committedRevisions.has(entry)) this.#markUnanalyzed(entry, error);
          continue;
        }
        this.#unanalyzedEntries.delete(entry);
        // The entry may have been retired, or reloaded with a fresher analysis, meanwhile.
        if (this.#committedRevisions.has(entry) && !index.hasEntry(entry)) index.commit(entry, analysis);
      }
    }
  }

  /** Kept as unknown: `requiresProcessRestart` falls back to a restart while it is loaded. */
  #markUnanalyzed(entry: string, error: unknown): void {
    this.#dependencies?.forget(entry);
    if (this.#unanalyzedEntries.has(entry)) return;
    this.#unanalyzedEntries.add(entry);
    emitDependencyAnalysisWarning(entry, error);
  }

  /** True while a loaded entry other than `source` has imports the graph could not analyze. */
  #hasUnanalyzedEntryBesides(source: string): boolean {
    for (const entry of this.#unanalyzedEntries) {
      if (entry === source) continue;
      if (this.#committedRevisions.has(entry) && !this.#dependencies?.hasEntry(entry)) return true;
    }
    return false;
  }

  #dependencyIndex(): Promise<ModuleDependencyIndex> {
    if (this.#dependencies) return Promise.resolve(this.#dependencies);
    this.#dependenciesReady ??= import('./module-dependency-index.js').then(({ ModuleDependencyIndex: Index }) => {
      // Package-name imports are followed only into watched roots: nothing else reports a change.
      this.#dependencies ??= new Index({
        followPackageImport: (source) => this.#watchRoots.some((root) => isWithin(root, source)),
      });
      return this.#dependencies;
    }).catch((error: unknown) => {
      // A failed load is not cached: the next reload tries again (as `scaffold-wizard-loader`).
      this.#dependenciesReady = undefined;
      throw error;
    });
    return this.#dependenciesReady;
  }

  invalidate(source: string): void | Promise<void> {
    const impacted = this.#dependencies?.affectedSources(source, this.#isRevisionable) ?? [];
    const packageTargets = this.#dependencies?.changedPackageImportTargets(
      source,
      (file) => this.#revisionableRoots.find((root) => isWithinRoot(root, file)),
    ) ?? [];
    this.#dependencies?.invalidate(source);
    this.#revision += 1;
    for (const entry of new Set([normalizeSourcePath(source), ...impacted])) {
      this.#entryRevisions.set(entry, this.#revision);
    }
    for (const target of packageTargets) this.#packageFileRevisions.set(target, this.#revision);
    const revisionsPublished = packageTargets.length > 0
      ? publishPackageFileRevisions(this.#hookOwner, packageTargets.map((target) => [target, String(this.#revision)] as const))
      : undefined;
    // The loader hook must know the revisionable roots and changed package files before the
    // importers load again.
    if (!revisionsPublished) return this.#rootsPublished;
    return Promise.all([this.#rootsPublished, revisionsPublished]).then(() => undefined);
  }

  /** Without a dependency graph yet (lazy tracking before `prepareInvalidation()`), only the source itself. */
  affectedSources(source: string): readonly string[] {
    return this.#dependencies?.affectedSources(source, this.#isRevisionable)
      ?? Object.freeze([normalizeSourcePath(source)]);
  }

  /** Loaded entries that keep their old instance of the source after a reload (#1250). */
  staleDependents(source: string): readonly string[] {
    return this.#dependencies?.staleDependents(source, this.#isRevisionable) ?? [];
  }

  updateRevisionableRoots(roots: readonly string[]): void {
    this.#assertOpen();
    const next = [...new Set(roots.map((root) => normalizeSourcePath(root)))].sort();
    if (next.length === this.#revisionableRoots.length && next.every((root, index) => root === this.#revisionableRoots[index])) return;
    this.#revisionableRoots = Object.freeze(next);
    for (const file of this.#packageFileRevisions.keys()) {
      if (!next.some((root) => isWithinRoot(root, file))) this.#packageFileRevisions.delete(file);
    }
    this.#rootsPublished = publishRevisionablePackageRoots(this.#hookOwner, next);
  }

  requiresProcessRestart(source: string): boolean {
    const normalized = normalizeSourcePath(source);
    const packageRoot = nearestWatchRoot(this.#watchRoots, normalized);
    // Installed packages and external paths are intentionally not watched.
    // The HMR coordinator turns this into a visible process restart reason.
    if (!packageRoot || isNodeModulesSource(packageRoot, normalized)) return true;
    if (packageRoot === this.#projectRoot && basename(normalized).startsWith('.env')) return true;
    // An entry whose analysis failed may import this source; only a restart is safe.
    // Sources no JS import can reach (Markdown, YAML) keep their normal reload decision below.
    if (isModuleImportableSource(normalized) && this.#hasUnanalyzedEntryBesides(normalized)) return true;
    // Native ESM query revisions do not invalidate CommonJS require.cache.
    // Keep .cjs/.cts entries and their statically discovered closure on the
    // process boundary until the module runtime owns a CJS cache transaction.
    if (['.cjs', '.cts'].includes(extname(normalized)) || this.#dependencies?.hasCommonJsImpact(normalized)) return true;
    // A helper with one or more loaded entry importers is safe: the planner
    // invalidates those owned entries and the generation query refreshes their
    // complete project-local import closure.
    if (this.affectedSources(normalized).length > 1) return false;
    // An already loaded ESM entry has the same revisioned import closure as a
    // capability entry. Its manifest may name plugin.ts or any other filename;
    // Runtime ownership, rather than directory spelling, chooses its reload.
    if (this.#entryRevisions.has(normalized) && isExecutableSource(normalized)) return false;
    const parts = relative(packageRoot, normalized).split(sep);
    const capability = parts.findIndex((part) => capabilityRoots.has(part));
    if (capability < 0) return isExecutableSource(normalized);
    const root = parts[capability];
    if (root === 'agents' || root === 'skills') {
      const local = parts.slice(capability + 1);
      if (isNestedDirectoryEntry(local)) return false;
      return extname(normalized) !== '.md';
    }
    if (root === 'commands') {
      const local = parts.slice(capability + 1);
      if (!isExecutableSource(normalized)) return extname(normalized) === '.json';
      return local.length < 2
        || !isCommandDirectorySegment(local[0] ?? '');
    }
    if (root === 'adapters' || root === 'components' || root === 'handlers'
      || root === 'hooks' || root === 'mcps' || root === 'middlewares'
      || root === 'pages' || root === 'prompt-sections' || root === 'schedules'
      || root === 'tools') {
      const local = parts.slice(capability + 1);
      if (!isExecutableSource(normalized)) return extname(normalized) === '.json';
      return local.length < 2
        || !isNamedCapabilityDirectory(local[0] ?? '', root === 'tools');
    }
    // Support files inside capability directories (e.g. commands/_utils.ts)
    // are not discovery entries: reloading the entry URL only bumps that
    // entry's zhin-generation, so the importer closure keeps the old code.
    return ['.cjs', '.cts', '.js', '.json', '.mjs', '.mts', '.ts', '.tsx']
      .includes(extname(normalized));
  }

  beginGeneration(): void {
    this.#assertOpen();
    if (this.#pendingDependencies) {
      throw new Error('A module generation transaction is already active');
    }
    this.#pendingDependencies = new Map();
    this.#pendingRevisions = new Map();
  }

  commitGeneration(sources: readonly string[]): void {
    this.#assertOpen();
    for (const [entry, analysis] of this.#pendingDependencies ?? []) {
      this.#dependencies?.commit(entry, analysis);
    }
    this.#pendingDependencies = undefined;
    for (const [entry, revision] of this.#pendingRevisions ?? []) this.#committedRevisions.set(entry, revision);
    this.#pendingRevisions = undefined;
    this.#dependencies?.retain(sources);
    const retained = new Set(sources.map(normalizeSourcePath));
    for (const entry of this.#entryRevisions.keys()) {
      if (!retained.has(entry)) this.#entryRevisions.delete(entry);
    }
    for (const entry of this.#committedRevisions.keys()) {
      if (!retained.has(entry)) this.#committedRevisions.delete(entry);
    }
    for (const entry of this.#unanalyzedEntries) {
      if (!retained.has(entry)) this.#unanalyzedEntries.delete(entry);
    }
    this.#evictRetiredRevisions();
  }

  get evictionStats(): ModuleEvictionStats {
    return { enabled: Boolean(this.#resolveEvictor()), evicted: this.#evicted };
  }

  #resolveEvictor(): EsmCacheEvictor | undefined {
    if (this.#evictor === undefined) {
      const option = this.#evictionOption;
      this.#evictor = option === false ? null : option === true ? getEsmCacheEvictor() ?? null : option;
    }
    return this.#evictor ?? undefined;
  }

  /**
   * A revision is live while the committed generation loaded some entry at it;
   * helpers inherit their importer's revision, so a URL whose revision no
   * committed entry was loaded at belongs only to retired generations (or to a
   * rolled-back attempt). Running code keeps its linked instances, so eviction
   * affects memory and never the identity of modules already in use.
   */
  #evictRetiredRevisions(): void {
    if (this.#revision === 0) return;
    const evictor = this.#resolveEvictor();
    if (!evictor) return;
    // Package files keep the revision of their latest change for every later importer.
    const live = new Set([...this.#committedRevisions.values(), ...this.#packageFileRevisions.values()].map(String));
    for (const href of evictor.urls()) {
      if (!href.startsWith('file:') || !href.includes('zhin-generation=')) continue;
      let revision: string | null;
      try {
        revision = new URL(href).searchParams.get('zhin-generation');
      } catch {
        continue;
      }
      if (revision !== null && !live.has(revision) && evictor.evict(href)) this.#evicted += 1;
    }
  }

  rollbackGeneration(): void {
    this.#pendingDependencies = undefined;
    this.#pendingRevisions = undefined;
  }

  updateWatchRoots(roots: readonly ModuleWatchRoot[]): void {
    this.#assertOpen();
    const next = normalizeWatchRoots([
      this.#projectRoot,
      ...roots.map((root) => root.root),
    ]);
    if (sameRoots(this.#watchRoots, next)) return;
    this.#watchRoots = next;
    // Cached closures followed package imports by the previous roots.
    this.#dependencies?.invalidateAll();
    for (const watcher of this.#watchers) watcher.replaceRoots(next);
  }

  watch(listener: (source: string) => void): Dispose {
    this.#assertOpen();
    if (!this.#watchEnabled) return () => undefined;
    const watcher = new PortableSourceWatcher(this.#watchRoots, listener);
    this.#watchers.add(watcher);
    return () => {
      watcher.close();
      this.#watchers.delete(watcher);
    };
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    for (const watcher of this.#watchers) watcher.close();
    this.#watchers.clear();
    this.#pendingDependencies = undefined;
    this.#dependencies?.clear();
    this.#entryRevisions.clear();
    this.#committedRevisions.clear();
    this.#unanalyzedEntries.clear();
    this.#pendingRevisions = undefined;
    this.#packageFileRevisions.clear();
    if (this.#revisionableRoots.length > 0) {
      this.#revisionableRoots = [];
      await publishRevisionablePackageRoots(this.#hookOwner, []);
    }
    await this.#tsxLoader?.close?.();
  }

  #assertOpen(): void {
    if (this.#closed) throw new Error('NativeDevelopmentModuleRuntime is closed');
  }
}

function isCommandDirectorySegment(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/u.test(value)
    || (!/[A-Z]/u.test(value) && /[^\x00-\x7F]/u.test(value) && !/[\s/\\]/u.test(value))
    || /^\[(?:\[)?(?:\.\.\.)?[a-zA-Z][a-zA-Z0-9]*\](?:\])?$/u.test(value);
}

function isNamedCapabilityDirectory(value: string, allowSnake: boolean): boolean {
  return allowSnake
    ? /^[a-z0-9][a-z0-9_-]*$/u.test(value)
    : /^[a-z0-9][a-z0-9-]*$/u.test(value);
}

function isDirectoryCapabilityEntry(parts: readonly string[]): boolean {
  return parts.length === 2
    && parts[1] === `index${extname(parts[1] ?? '')}`
    && ['.cjs', '.cts', '.js', '.mjs', '.mts', '.ts', '.tsx'].includes(extname(parts[1] ?? ''));
}

function isNestedDirectoryEntry(parts: readonly string[]): boolean {
  const index = parts.indexOf('tools');
  const hookIndex = parts.indexOf('hooks');
  const capability = index >= 0 ? index : hookIndex;
  return capability >= 1 && isDirectoryCapabilityEntry(parts.slice(capability + 1));
}

export function supportsNativeTypeScript(
  version = process.versions.node,
  execArguments: readonly string[] = process.execArgv,
  nodeOptions = process.env.NODE_OPTIONS ?? '',
): boolean {
  if (
    execArguments.includes('--experimental-strip-types')
    || /(?:^|\s)--experimental-strip-types(?:\s|$)/u.test(nodeOptions)
  ) return true;
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18);
}

export function assertNativeTypeScriptSupport(): void {
  if (supportsNativeTypeScript()) return;
  throw new Error([
    `Node ${process.versions.node} does not enable native TypeScript by default.`,
    'Use Node >=22.18.0 or start Node with --experimental-strip-types.',
  ].join(' '));
}

function isUnsupportedTsxError(error: unknown): boolean {
  return error instanceof Error
    && 'code' in error
    && error.code === 'ERR_UNKNOWN_FILE_EXTENSION';
}

/** The polling fallback walks every watch root synchronously, so it must stay infrequent. */
const pollIntervalMs = 1000;
const nativeRetryInitialDelayMs = 5_000;
const nativeRetryMaxDelayMs = 60_000;

class PortableSourceWatcher {
  #watchers = new Set<SourceTreeWatch>();
  #pollTimer?: NodeJS.Timeout;
  #retryTimer?: NodeJS.Timeout;
  #retryDelayMs = nativeRetryInitialDelayMs;
  #nativeSince = 0;
  #snapshot: ReadonlyMap<string, number>;
  #closed = false;
  #roots: readonly string[];

  constructor(
    roots: readonly string[],
    private readonly listener: (source: string) => void,
  ) {
    this.#roots = normalizeWatchRoots(roots);
    this.#snapshot = sourceSnapshot(this.#roots);
    if (!this.#attachNativeWatchers()) this.#startPolling();
  }

  replaceRoots(roots: readonly string[]): void {
    if (this.#closed) return;
    const next = normalizeWatchRoots(roots);
    if (sameRoots(this.#roots, next)) return;
    // The root set and polling snapshot change together. Native handles are
    // replaced afterwards; stale handles are filtered by the committed set.
    this.#roots = next;
    this.#snapshot = sourceSnapshot(next);
    // While polling, the scheduled native retry picks the new roots up.
    if (!this.#pollTimer && !this.#attachNativeWatchers()) this.#startPolling();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#closeNativeWatchers();
    if (this.#pollTimer) clearInterval(this.#pollTimer);
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#pollTimer = undefined;
    this.#retryTimer = undefined;
  }

  /** Replaces the native handles for the current roots; false when the platform refuses. */
  #attachNativeWatchers(): boolean {
    if (this.#closed) return false;
    const next = new Set<SourceTreeWatch>();
    try {
      for (const root of this.#roots) {
        const watcher: SourceTreeWatch = watchSourceTree(root, (source) => {
          if (!this.#roots.includes(root)) return;
          if (isWatchedSource(source) && !isIgnoredSource(root, source)) this.listener(source);
        }, () => {
          // A handle that was already replaced or closed must not degrade the live ones.
          if (this.#watchers.has(watcher)) this.#startPolling();
        });
        next.add(watcher);
      }
    } catch {
      for (const watcher of next) watcher.close();
      return false;
    }
    const previous = this.#watchers;
    this.#watchers = next;
    this.#nativeSince = Date.now();
    for (const watcher of previous) watcher.close();
    return true;
  }

  #startPolling(): void {
    if (this.#closed) return;
    // Watchers that stayed healthy for a while earn a fresh backoff; a flapping platform does not.
    if (this.#watchers.size > 0 && Date.now() - this.#nativeSince >= nativeRetryMaxDelayMs) {
      this.#retryDelayMs = nativeRetryInitialDelayMs;
    }
    this.#closeNativeWatchers();
    this.#pollTimer ??= setInterval(() => this.#poll(), pollIntervalMs);
    this.#scheduleNativeRetry();
  }

  #poll(): void {
    const next = sourceSnapshot(this.#roots);
    const sources = new Set([...this.#snapshot.keys(), ...next.keys()]);
    for (const source of sources) {
      if (this.#snapshot.get(source) !== next.get(source)) this.listener(source);
    }
    this.#snapshot = next;
  }

  /** Polling is a degraded mode: keep trying to get native watching back, with backoff. */
  #scheduleNativeRetry(): void {
    if (this.#closed || this.#retryTimer) return;
    const delay = this.#retryDelayMs;
    this.#retryDelayMs = Math.min(delay * 2, nativeRetryMaxDelayMs);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      if (this.#closed || !this.#pollTimer) return;
      if (!this.#attachNativeWatchers()) {
        this.#scheduleNativeRetry();
        return;
      }
      clearInterval(this.#pollTimer);
      this.#pollTimer = undefined;
      // Report what changed between the last poll and the native handles attaching.
      this.#poll();
    }, delay);
  }

  #closeNativeWatchers(): void {
    for (const watcher of this.#watchers) watcher.close();
    this.#watchers.clear();
  }
}

interface SourceTreeWatch {
  close(): void;
}

/**
 * Node's recursive `fs.watch` on Linux follows each file by inode: after an
 * editor saves by writing a temp file and renaming it over the source (vim,
 * JetBrains safe write, `sed -i`), later edits to that file are never reported.
 * A non-recursive watch on each directory reports its entries by name, so
 * Linux watches the tree one directory at a time.
 */
const perDirectoryWatching = process.platform === 'linux';

/** Reports absolute paths below root; onError fires once a handle fails. Throws when the platform refuses. */
function watchSourceTree(
  root: string,
  onSource: (source: string) => void,
  onError: () => void,
): SourceTreeWatch {
  if (perDirectoryWatching) return new DirectoryTreeWatcher(root, onSource, onError);
  const watcher = watchDirectory(root, { recursive: true }, (_event, name) => {
    if (name) onSource(resolve(root, name.toString()));
  });
  watcher.on('error', onError);
  return watcher;
}

class DirectoryTreeWatcher implements SourceTreeWatch {
  /** Handle per watched directory, with the directory identity it was attached to. */
  readonly #handles = new Map<string, { readonly handle: FSWatcher; readonly identity: string }>();
  #closed = false;

  constructor(
    private readonly root: string,
    private readonly onSource: (source: string) => void,
    private readonly onError: () => void,
  ) {
    // Like a recursive watch of a missing root: refuse, so polling takes over.
    if (directoryIdentity(root) === undefined) {
      throw Object.assign(new Error(`watch root is not a directory: ${root}`), { code: 'ENOENT' });
    }
    try {
      this.#watchTree(root);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    this.#closed = true;
    for (const { handle } of this.#handles.values()) handle.close();
    this.#handles.clear();
  }

  /**
   * Attaches before listing, so entries created in between still raise an event. A directory
   * that vanished before its handle attached is skipped; other refusals (EMFILE, ENOSPC) throw.
   */
  #watchTree(directory: string): void {
    if (this.#closed || this.#handles.has(directory)) return;
    // Taken before attaching: a directory replaced in between is noticed at its next event.
    const identity = directoryIdentity(directory);
    if (identity === undefined) return;
    let handle: FSWatcher;
    try {
      handle = watchDirectory(directory, { recursive: false }, (event, name) => {
        if (name) this.#onEntry(directory, handle, event, name.toString());
      });
    } catch (error) {
      if (!isExistingDirectory(directory)) return;
      throw error;
    }
    handle.on('error', () => this.#onHandleError(directory, handle));
    this.#handles.set(directory, { handle, identity });
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
        this.#watchTree(resolve(directory, entry.name));
      }
    }
  }

  #onEntry(directory: string, handle: FSWatcher, event: string, name: string): void {
    // A replaced handle may still deliver a last event for the directory it watched.
    if (this.#closed || this.#handles.get(directory)?.handle !== handle) return;
    const source = resolve(directory, name);
    // A removed or moved directory's own handle reports it as a rename of the directory's
    // name. The handle is dead from then on, even if a directory of that name is back already:
    // attach to whatever is there now. A same-named child leaves the identity unchanged.
    if (
      event === 'rename' && name === basename(directory) && !existsSync(source)
      && directoryIdentity(directory) !== this.#handles.get(directory)?.identity
    ) {
      this.#unwatchTree(directory);
      // A vanished root is the platform's business again: polling retries it.
      if (directory === this.root && !isExistingDirectory(directory)) this.onError();
      else this.#rewatch(directory);
      return;
    }
    const identity = directoryIdentity(source);
    const watched = this.#handles.get(source);
    if (watched) {
      // Unchanged: an event about the directory entry itself (e.g. its mtime).
      if (identity === watched.identity) return;
      // Removed, renamed away, or replaced by a new directory of the same name.
      this.#unwatchTree(source);
    }
    if (identity !== undefined) {
      if (!ignoredDirectories.has(name)) this.#rewatch(source);
      return;
    }
    this.onSource(source);
  }

  /** Watches a directory that (re)appeared and reports the files it brought along. */
  #rewatch(directory: string): void {
    if (!isExistingDirectory(directory)) return;
    try {
      this.#watchTree(directory);
    } catch {
      this.onError();
      return;
    }
    // Files moved in with the directory existed before its handle attached.
    for (const file of sourceSnapshot([directory]).keys()) this.onSource(file);
  }

  #onHandleError(directory: string, handle: FSWatcher): void {
    if (this.#handles.get(directory)?.handle !== handle) return;
    if (isExistingDirectory(directory)) this.onError();
    else this.#unwatchTree(directory);
  }

  #unwatchTree(directory: string): void {
    const prefix = directory + sep;
    for (const [path, { handle }] of this.#handles) {
      if (path === directory || path.startsWith(prefix)) {
        handle.close();
        this.#handles.delete(path);
      }
    }
  }
}

/**
 * Identity of a directory (not followed through a symlink, like sourceSnapshot), undefined when
 * the path is not one (any more). The birth time tells a directory created again on a reused
 * inode apart; file systems without one report 0.
 */
function directoryIdentity(path: string): string | undefined {
  try {
    const stats = lstatSync(path);
    return stats.isDirectory() ? `${stats.dev}:${stats.ino}:${stats.birthtimeMs}` : undefined;
  } catch {
    return undefined;
  }
}

function isExistingDirectory(path: string): boolean {
  try { return lstatSync(path).isDirectory(); }
  catch { return false; }
}

function sourceSnapshot(roots: readonly string[]): ReadonlyMap<string, number> {
  const result = new Map<string, number>();
  const visit = (directory: string): void => {
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
        visit(resolve(directory, entry.name));
      } else if (entry.isFile()) {
        const source = resolve(directory, entry.name);
        if (!isWatchedSource(source)) continue;
        try { result.set(source, statSync(source).mtimeMs); }
        catch { /* The next poll reports a concurrent unlink. */ }
      }
    }
  };
  for (const root of roots) visit(root);
  return result;
}

/** Shared by the native watcher and the polling fallback, so both skip the same files. */
function isWatchedSource(source: string): boolean {
  const name = source.slice(source.lastIndexOf(sep) + 1);
  // Editor temp/backup files (e.g. `.!97910!index.ts`, `.env.swp`) never reload (#857).
  if (isEditorTempFile(name)) return false;
  return watchedExtensions.has(extname(source)) || name.startsWith('.env');
}

/** Mirrors sourceSnapshot: any path segment matching an ignored directory opts out. */
function isIgnoredSource(root: string, source: string): boolean {
  return relative(root, source).split(sep).some((segment) => ignoredDirectories.has(segment));
}

function isExecutableSource(source: string): boolean {
  return ['.cjs', '.cts', '.js', '.mjs', '.mts', '.ts', '.tsx'].includes(extname(source));
}

/**
 * Watched source types that no `import` can load: Node has no loader for them and the module
 * runtime registers none. JSON stays importable (`with { type: 'json' }`), as does any unknown type.
 */
const nonImportableExtensions = new Set(['.md', '.yaml', '.yml']);

function isModuleImportableSource(source: string): boolean {
  return !nonImportableExtensions.has(extname(source));
}

/**
 * Reports an entry whose import analysis failed, once per failure (#1250). While it
 * stays loaded, every reload of another importable source falls back to a process restart.
 */
function emitDependencyAnalysisWarning(entry: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  process.emitWarning(
    `Cannot analyze the imports of ${entry}: ${reason}. Until it is analyzed, reloading any other `
      + 'module source restarts the process instead of reloading in place.',
    { type: 'ZhinModuleRuntimeWarning', code: 'ZHIN_DEPENDENCY_ANALYSIS_FAILED', detail: JSON.stringify({ entry }) },
  );
}

function isNativeTypeScriptSource(source: string): boolean {
  return ['.cts', '.mts', '.ts'].includes(extname(source));
}

function isWithin(root: string, source: string): boolean {
  const child = relative(root, source);
  return child === '' || (!child.startsWith('..') && !isAbsolute(child));
}

function nearestWatchRoot(roots: readonly string[], source: string): string | undefined {
  return roots.find((root) => isWithin(root, source));
}

function isNodeModulesSource(root: string, source: string): boolean {
  return relative(root, source).split(sep).some((part) => part === 'node_modules');
}

function normalizeWatchRoots(roots: readonly string[]): readonly string[] {
  const sorted = [...new Set(roots.map((root) => normalizeSourcePath(root)))].sort(
    (left, right) => left.length - right.length,
  );
  return Object.freeze(sorted.filter((root, index) =>
    !sorted.slice(0, index).some((parent) => isWithin(parent, root)),
  ));
}

function sameRoots(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((root, index) => root === right[index]);
}

function isWithinRoot(root: string, source: string): boolean {
  const child = relative(root, normalizeSourcePath(source));
  return child === '' || (!child.startsWith('..') && !isAbsolute(child));
}

import { pathToFileURL } from 'node:url';
import {
  runWithPluginCollector,
  type CollectedCapabilityEntry,
  type Dispose,
} from '@zhin.js/plugin-runtime';
import type { ClientModuleRequest } from '@zhin.js/feature-kit';

export interface ModuleWatchRoot {
  readonly root: string;
  readonly source: 'workspace' | 'local';
}

export interface ModuleRuntime {
  load<T = unknown>(source: string): Promise<T>;
  /** Returns ambient capabilities captured when `moduleNamespace` was evaluated, if any. */
  getAmbientCapabilities?(moduleNamespace: object): readonly CollectedCapabilityEntry[] | undefined;
  /** Optional compiler/manifest adapter for browser modules such as Page and Layout. */
  loadClientModule?<T = unknown>(source: string, request: ClientModuleRequest): Promise<T>;
  invalidate?(source: string): Promise<void> | void;
  /**
   * Completes whatever the dependency queries below need before a reload transaction asks them
   * (#1250 `prod-runs-dependency-index`): a runtime that skips import analysis while nothing
   * watches files builds its graph here. The HMR coordinator awaits it before each transaction.
   */
  prepareInvalidation?(): Promise<void>;
  affectedSources?(source: string): readonly string[];
  /**
   * Loaded entries that import the source but keep their old module instance after a reload
   * (#1250 `hmr-stale-cross-package-import`): e.g. a package-name import of a package that is
   * not a mounted local Plugin. Reported as possibly stale dependents; empty when unknown.
   */
  staleDependents?(source: string): readonly string[];
  /** Mounted local Plugin package roots whose package-name imports reload with their importer (#1250). */
  updateRevisionableRoots?(roots: readonly string[]): void;
  /** True when this adapter cannot invalidate the complete importer closure safely. */
  requiresProcessRestart?(source: string): boolean;
  /** Starts staging module metadata for a generation transaction. */
  beginGeneration?(): void;
  /** Commits staged metadata and the active module set after the generation commits. */
  commitGeneration?(sources: readonly string[]): void;
  /** Discards metadata staged by a failed generation transaction. */
  rollbackGeneration?(): void;
  /** Replaces the local package roots after a generation commits. */
  updateWatchRoots?(roots: readonly ModuleWatchRoot[]): void;
  watch?(listener: (source: string) => void): Dispose;
  close(): Promise<void>;
}

export class EsmModuleRuntime implements ModuleRuntime {
  readonly #ambientCapabilities = new WeakMap<object, readonly CollectedCapabilityEntry[]>();

  async load<T>(source: string): Promise<T> {
    const { result, entries } = await runWithPluginCollector(
      () => import(pathToFileURL(source).href) as Promise<T>,
    );
    if (entries.length > 0 && result && typeof result === 'object') {
      this.#ambientCapabilities.set(result, entries);
    }
    return result;
  }

  getAmbientCapabilities(moduleNamespace: object): readonly CollectedCapabilityEntry[] | undefined {
    return this.#ambientCapabilities.get(moduleNamespace);
  }

  async close(): Promise<void> {}
}

import type { CollectedCapabilityEntry, Dispose } from '@zhin.js/plugin-runtime';
import type { ClientModuleRequest } from '@zhin.js/feature-kit';
import type { ModuleRuntime, ModuleWatchRoot } from '@zhin.js/runtime';
import type { ClientModuleLoader } from './types.js';

/** Adds client artifact loading while preserving the server ModuleRuntime authority. */
export class ClientBuildModuleRuntime implements ModuleRuntime {
  constructor(
    private readonly server: ModuleRuntime,
    private readonly client: ClientModuleLoader,
  ) {}

  load<T = unknown>(source: string): Promise<T> {
    return this.server.load<T>(source);
  }

  getAmbientCapabilities(moduleNamespace: object): readonly CollectedCapabilityEntry[] | undefined {
    return this.server.getAmbientCapabilities?.(moduleNamespace);
  }

  loadClientModule<T = unknown>(source: string, request: ClientModuleRequest): Promise<T> {
    return this.client.load<T>(source, request);
  }

  invalidate(source: string): Promise<void> | void {
    return this.server.invalidate?.(source);
  }

  prepareInvalidation(): Promise<void> {
    return this.server.prepareInvalidation?.() ?? Promise.resolve();
  }

  affectedSources(source: string): readonly string[] {
    return this.server.affectedSources?.(source) ?? [source];
  }

  staleDependents(source: string): readonly string[] {
    return this.server.staleDependents?.(source) ?? [];
  }

  updateRevisionableRoots(roots: readonly string[]): void {
    this.server.updateRevisionableRoots?.(roots);
  }

  requiresProcessRestart(source: string): boolean {
    return this.server.requiresProcessRestart?.(source) ?? false;
  }

  beginGeneration(): void {
    this.server.beginGeneration?.();
  }

  commitGeneration(sources: readonly string[]): void {
    this.server.commitGeneration?.(sources);
  }

  rollbackGeneration(): void {
    this.server.rollbackGeneration?.();
  }

  updateWatchRoots(roots: readonly ModuleWatchRoot[]): void {
    this.server.updateWatchRoots?.(roots);
  }

  watch(listener: (source: string) => void): Dispose {
    return this.server.watch?.(listener) ?? (() => undefined);
  }

  close(): Promise<void> {
    return this.server.close();
  }
}

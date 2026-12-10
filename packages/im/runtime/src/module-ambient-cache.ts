import type { CollectedCapabilityEntry } from '@zhin.js/plugin-runtime';

/**
 * Process-scoped WeakMap associating an evaluated ESM module namespace object with the
 * ambient capabilities (`command()`, `middleware()`, etc.) recorded during its top-level
 * evaluation. Node's ESM module cache is process-wide per URL, so a second `ModuleRuntime`
 * instance importing the same cached URL receives the identical namespace object without
 * re-executing top-level code; keying by the immutable namespace object ensures ambient
 * capabilities remain observable without leaking memory once the module is evicted/GC'd.
 */
const moduleAmbientCapabilities = new WeakMap<object, readonly CollectedCapabilityEntry[]>();

export function rememberModuleAmbientCapabilities(
  moduleNamespace: unknown,
  entries: readonly CollectedCapabilityEntry[],
): void {
  if (entries.length > 0 && moduleNamespace && typeof moduleNamespace === 'object') {
    moduleAmbientCapabilities.set(moduleNamespace, entries);
  }
}

export function readModuleAmbientCapabilities(
  moduleNamespace: object,
): readonly CollectedCapabilityEntry[] | undefined {
  return moduleAmbientCapabilities.get(moduleNamespace);
}

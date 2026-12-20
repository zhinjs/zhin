import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * One ambient capability registration captured while evaluating a plugin entry module
 * inside `runWithPluginCollector`.
 */
export interface CollectedCapabilityEntry {
  readonly featureId: string;
  readonly name: string;
  readonly definition: unknown;
}

const collectorStorage = new AsyncLocalStorage<CollectedCapabilityEntry[]>();

/**
 * Evaluates `fn` inside a generation-scoped ambient capability collector.
 * Concurrent and nested loads are isolated via `AsyncLocalStorage`.
 */
export async function runWithPluginCollector<T>(
  fn: () => Promise<T> | T,
): Promise<{ readonly result: T; readonly entries: readonly CollectedCapabilityEntry[] }> {
  const entries: CollectedCapabilityEntry[] = [];
  const result = await collectorStorage.run(entries, fn);
  return {
    result,
    entries: Object.freeze([...entries]),
  };
}

/**
 * Records a capability definition into the currently active plugin load scope.
 * Returns `true` when recorded inside an active `runWithPluginCollector` scope,
 * or `false` when called outside a load scope.
 */
export function recordAmbientCapability(
  featureId: string,
  name: string,
  definition: unknown,
): boolean {
  const entries = collectorStorage.getStore();
  if (!entries) return false;
  entries.push(Object.freeze({ featureId, name, definition }));
  return true;
}

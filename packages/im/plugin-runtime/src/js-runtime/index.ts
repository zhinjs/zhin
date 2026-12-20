/**
 * `@zhin.js/plugin-runtime/js-runtime`: the one place Zhin adapts to the JavaScript runtime it runs on (Node.js,
 * Bun). Other packages ask {@link currentRuntime} for a {@link JsRuntimeProfile} instead of testing
 * `globalThis.Bun`, `process.versions.*`, `process.execPath` or Node-only module APIs themselves;
 * `pnpm check:runtime-branches` keeps it that way.
 */
import { bunGlobal, bunRuntime } from './adapters/bun.js';
import { nodeRuntime } from './adapters/node.js';
import type { JsRuntimeProfile } from './types.js';

export type {
  ChildCommand,
  ChildCommandOptions,
  ChildScript,
  JsRuntimeId,
  JsRuntimeProfile,
  JsRuntimeRequirement,
  ModuleHookMode,
  ModuleHookSet,
  NodeSyncModuleHooks,
} from './types.js';
export { BUN_VERSION_RANGE, bunGlobal, bunRuntime, type BunGlobal } from './adapters/bun.js';
export { isNodeVersionSupported, NODE_VERSION_RANGE, nodeRuntime, type NodeModuleApi } from './adapters/node.js';

/** Picks the adapter for the runtime of `globals` (Bun when its global is there, Node otherwise). */
export function detectRuntime(globals: object = globalThis): JsRuntimeProfile {
  const bun = bunGlobal(globals);
  return bun ? bunRuntime(bun) : nodeRuntime();
}

let current: JsRuntimeProfile | undefined;

/** The profile of the runtime this process runs on. */
export function currentRuntime(): JsRuntimeProfile {
  current ??= detectRuntime();
  return current;
}

import type { JsRuntimeProfile, ModuleHookMode, ModuleHookSet } from '../types.js';
import { installBunModuleHooks, type BunModuleHookRuntime } from './bun-module-hooks.js';
import { isAtLeast, pickOptions, requirementError, scriptCommand } from './shared.js';

/** Bun 1.5.0 is the first release with `node:sqlite`. */
export const BUN_VERSION_RANGE = '>=1.5.0';
const BUN_MINIMUM = '1.5.0';

/** Resolution options a Bun child keeps from its parent (Bun takes no V8 / Node loader flags). */
const INHERITED_OPTIONS = new Set(['--conditions', '--preload', '--require', '-r']);

/** The part of the Bun global this adapter uses. */
export interface BunGlobal extends BunModuleHookRuntime {
  readonly version: string;
  readonly Transpiler: new (options: { readonly loader: 'js' | 'jsx' | 'ts' | 'tsx' }) => {
    scanImports(source: string): ReadonlyArray<{ readonly path: string }>;
    transformSync(source: string): string;
  };
}

/** The Bun global when this process runs on Bun. */
export function bunGlobal(globals: object = globalThis): BunGlobal | undefined {
  const bun = (globals as { Bun?: Partial<BunGlobal> }).Bun;
  return typeof bun?.version === 'string'
    && typeof bun.plugin === 'function'
    && typeof bun.resolveSync === 'function'
    && typeof bun.Transpiler === 'function'
    ? bun as BunGlobal
    : undefined;
}

export function bunRuntime(
  bun: BunGlobal,
  nodeCompatVersion: string = process.versions.node,
  executable: string = process.execPath,
): JsRuntimeProfile {
  const profile: JsRuntimeProfile = {
    id: 'bun',
    name: 'Bun',
    version: bun.version,
    nodeCompatVersion,
    requirement: () => ({ supported: isAtLeast(bun.version, BUN_MINIMUM), found: bun.version, range: BUN_VERSION_RANGE }),
    assertSupported(action) {
      const requirement = profile.requirement();
      if (!requirement.supported) throw requirementError('Bun', action, requirement);
    },
    childExecArguments: (execArguments = process.execArgv) => Object.freeze(pickOptions(execArguments, INHERITED_OPTIONS)),
    // Bun runs TypeScript and ES modules natively; Node flags have no counterpart.
    childCommand: (options) => scriptCommand(executable, options, []),
    installModuleHooks(hooks: ModuleHookSet): ModuleHookMode {
      // No `module.registerHooks()` on Bun and `module.register()` is a no-op there.
      installBunModuleHooks(bun, {
        hasPackageFileRevisions: hooks.hasPackageFileRevisions,
        packageFileRevision: hooks.packageFileRevision,
        transpileJsx: hooks.transpileJsx,
      });
      return 'bun-plugin';
    },
    stripTypeScriptTypes: (source) => new bun.Transpiler({ loader: 'ts' }).transformSync(source),
  };
  return profile;
}

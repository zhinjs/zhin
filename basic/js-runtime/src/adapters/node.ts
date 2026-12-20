import * as nodeModule from 'node:module';
import type { JsRuntimeProfile, ModuleHookMode, ModuleHookSet, NodeSyncModuleHooks } from '../types.js';
import { isAtLeast, pickOptions, requirementError, scriptCommand } from './shared.js';

/**
 * Lowest supported Node.js: `@zhin.js/ai` depends on undici 8 (engines `>=22.19.0`), which crashes
 * on Node 20 (no `webidl.util.markAsUncloneable`). Same as the repository and create-zhin-app engines.
 */
export const NODE_VERSION_RANGE = '>=22.19.0';
const NODE_MINIMUM = '22.19.0';

const DISABLE_EXPERIMENTAL_WARNING_FLAG = '--disable-warning=ExperimentalWarning';
const COMPACT_SEMI_SPACE_FLAG = '--max-semi-space-size=2';
/** Loader / resolution options a Node child keeps from its parent. */
const INHERITED_OPTIONS = new Set([
  '--conditions',
  '--experimental-loader',
  '--import',
  '--loader',
  '--max-semi-space-size',
  '--require',
  '-C',
  '-r',
]);

type RegisterHooks = (hooks: NodeSyncModuleHooks) => unknown;
type Register = (specifier: string | URL) => void;
type StripTypeScriptTypes = (source: string, options: { mode: 'strip' }) => string;

function hasExplicitSemiSpaceOption(execArguments: readonly string[], nodeOptions: string | undefined): boolean {
  if (execArguments.some((argument) => argument === '--max-semi-space-size' || argument.startsWith('--max-semi-space-size='))) {
    return true;
  }
  return typeof nodeOptions === 'string' && /(?:^|\s)--max-semi-space-size(?:=|\s|$)/u.test(nodeOptions);
}

/** Whether a Node.js version (`v22.19.0` or `22.19.0`) is supported. */
export function isNodeVersionSupported(version: string = process.version): boolean {
  return isAtLeast(version, NODE_MINIMUM);
}

/** The Node module API this adapter uses; a parameter so tests can pass a stand-in. */
export interface NodeModuleApi {
  readonly registerHooks?: RegisterHooks;
  readonly register?: Register;
  readonly stripTypeScriptTypes?: StripTypeScriptTypes;
}

export function nodeRuntime(
  moduleApi: NodeModuleApi = nodeModule as unknown as NodeModuleApi,
  version: string = process.version,
  executable: string = process.execPath,
): JsRuntimeProfile {
  const profile: JsRuntimeProfile = {
    id: 'node',
    name: 'Node.js',
    version,
    nodeCompatVersion: version.replace(/^v/u, ''),
    requirement: () => ({ supported: isNodeVersionSupported(version), found: version, range: NODE_VERSION_RANGE }),
    assertSupported(action) {
      const requirement = profile.requirement();
      if (!requirement.supported) throw requirementError('Node', action, requirement);
    },
    childExecArguments(execArguments = process.execArgv, environment = process.env) {
      const compactSemiSpace = hasExplicitSemiSpaceOption(execArguments, environment.NODE_OPTIONS)
        ? []
        : [COMPACT_SEMI_SPACE_FLAG];
      return Object.freeze([
        ...pickOptions(execArguments, INHERITED_OPTIONS),
        ...compactSemiSpace,
        '--experimental-strip-types',
        DISABLE_EXPERIMENTAL_WARNING_FLAG,
      ]);
    },
    childCommand: (options) => scriptCommand(executable, options, options.nodeFlags ?? []),
    installModuleHooks(hooks: ModuleHookSet): ModuleHookMode {
      // In-thread hooks avoid a cross-thread round trip for every import (about 0.5–0.6 s of startup).
      if (typeof moduleApi.registerHooks === 'function') {
        moduleApi.registerHooks(hooks.nodeSyncHooks);
        return 'in-thread';
      }
      if (typeof moduleApi.register !== 'function') {
        throw new Error('This Node.js has neither module.registerHooks() nor module.register()');
      }
      moduleApi.register(hooks.nodeAsyncHooksUrl);
      return 'loader-thread';
    },
    stripTypeScriptTypes(source) {
      const strip = moduleApi.stripTypeScriptTypes;
      return typeof strip === 'function' ? strip(source, { mode: 'strip' }) : undefined;
    },
  };
  return profile;
}

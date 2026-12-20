/** JavaScript runtimes Zhin has an adapter for. */
export type JsRuntimeId = 'node' | 'bun';

/**
 * How {@link JsRuntimeProfile.installModuleHooks} applied the hooks:
 *
 * - `in-thread`: Node `module.registerHooks()` (synchronous, on the importing thread).
 * - `loader-thread`: Node `module.register()` (hooks on a separate loader thread; revisions
 *   published in this thread are not visible there).
 * - `bun-plugin`: a runtime `Bun.plugin()` that rewrites revisioned modules.
 */
export type ModuleHookMode = 'in-thread' | 'loader-thread' | 'bun-plugin';

/** Node's synchronous module hooks (`module.registerHooks()`), typed loosely on purpose. */
export interface NodeSyncModuleHooks {
  readonly resolve: (...args: never[]) => unknown;
  readonly load: (...args: never[]) => unknown;
}

/**
 * Zhin's module semantics, in the shapes each adapter consumes. Every runtime gets the whole set;
 * the adapter applies what it can:
 *
 * - generation revisions (`?zhin-generation=N`) inherited by a revisioned module's local imports,
 * - package-name imports of changed workspace Plugin files loaded at their published revision,
 * - the `.js` → `.ts` remap of TypeScript sources and local JSX transpiling.
 */
export interface ModuleHookSet {
  /** Hooks for Node `module.registerHooks()`. */
  readonly nodeSyncHooks: NodeSyncModuleHooks;
  /**
   * URL of a module exporting async `resolve` / `load` hooks, for Node `module.register()` where
   * `module.registerHooks()` is missing.
   */
  readonly nodeAsyncHooksUrl: string | URL;
  /** Whether any module runtime published a package file revision (skips resolving otherwise). */
  readonly hasPackageFileRevisions: () => boolean;
  /** The revision a package-name import of this file URL loads at, or `undefined`. */
  readonly packageFileRevision: (url: string) => string | undefined;
  /** JavaScript for a local `.tsx` / `.jsx` file, or `undefined` to let the runtime transpile it. */
  readonly transpileJsx: (filePath: string, source: string, loader: 'tsx' | 'jsx') => string | undefined;
}

/** What a child process should run: a script file, or source text (`-e`). */
export type ChildScript =
  | { readonly entry: string; readonly eval?: never }
  | { readonly eval: string; readonly entry?: never };

export type ChildCommandOptions = ChildScript & {
  /** Arguments after the script. */
  readonly args?: readonly string[];
  /**
   * Node CLI flags for the child (`--disable-warning=…`, `--input-type=module`, …). Runtimes that
   * do not take Node flags drop them; runtime-neutral settings belong in {@link childExecArguments}.
   */
  readonly nodeFlags?: readonly string[];
  /** Flags from {@link JsRuntimeProfile.childExecArguments} of this same runtime, kept as they are. */
  readonly execArguments?: readonly string[];
};

export interface ChildCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export interface JsRuntimeRequirement {
  /** Whether this process' runtime version meets {@link range}. */
  readonly supported: boolean;
  /** The runtime's own version, e.g. `v22.23.0` or `1.5.0`. */
  readonly found: string;
  /** The supported range, e.g. `>=22.19.0`. */
  readonly range: string;
}

/**
 * Everything Zhin does differently per JavaScript runtime. Code outside the adapters asks the
 * profile of {@link currentRuntime} instead of testing `globalThis.Bun`, `process.versions.*`
 * or Node-only APIs itself (`pnpm check:runtime-branches` enforces this).
 */
export interface JsRuntimeProfile {
  readonly id: JsRuntimeId;
  /** Display name: `Node.js`, `Bun`. */
  readonly name: string;
  /** The runtime's own version (`process.version` on Node, `Bun.version` on Bun). */
  readonly version: string;
  /** The Node.js version the runtime reports for compatibility (`process.versions.node`). */
  readonly nodeCompatVersion: string;
  /** Whether Zhin supports this runtime version. */
  requirement(): JsRuntimeRequirement;
  /** Throws a readable error when {@link requirement} is not met. */
  assertSupported(action: string): void;
  /**
   * Flags a child running Zhin (the supervised instance, the gateway daemon) starts with: the
   * loader / condition flags of this process, plus the runtime's own defaults.
   */
  childExecArguments(execArguments?: readonly string[], environment?: Readonly<Record<string, string | undefined>>): readonly string[];
  /** Command and arguments that run a script (or source text) on this runtime in a child process. */
  childCommand(options: ChildCommandOptions): ChildCommand;
  /** Installs Zhin's module hooks for this process; call once. */
  installModuleHooks(hooks: ModuleHookSet): ModuleHookMode;
  /**
   * Strips TypeScript types from `source` the way this runtime runs `.ts` files, throwing on a
   * syntax error. `undefined` when the runtime has no such transform available.
   */
  stripTypeScriptTypes(source: string): string | undefined;
}

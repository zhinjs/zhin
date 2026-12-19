import { readFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Bun counterpart of the Node module hooks in `typescript-specifier-remap.ts`.
 *
 * Bun has no `module.registerHooks()` and `module.register()` is a no-op there, so the
 * generation revisions that make HMR reload a module's whole relative import closure (and
 * package-name imports of changed workspace Plugin files, #1250) are applied with a runtime
 * `Bun.plugin()` instead:
 *
 * - Bun drops the query from an importer, so a relative import cannot inherit
 *   `?zhin-generation=` at resolve time the way the Node hook does. `onLoad` of a module loaded
 *   at a revision therefore rewrites its own local import specifiers to carry that revision.
 * - `onResolve` of a package-name import resolves the file and appends the revision its module
 *   runtime published for it, as `inheritGenerationRevision` does on Node.
 * - Local `.tsx` / `.jsx` go through the same transpiler as on Node, so the JSX settings
 *   (`jsxImportSource` default `zhin.js`, pragmas, tsconfig) do not depend on the runtime.
 *
 * Bun resolves a missing `.js` to its `.ts` sibling by itself, so the TypeScript remap of the
 * resolve hook needs no counterpart.
 */

const GENERATION_PARAMETER = 'zhin-generation';

/** The part of Bun's API these hooks use. */
export interface BunModuleHookRuntime {
  plugin(plugin: {
    readonly name: string;
    setup(build: BunPluginBuild): void;
  }): unknown;
  resolveSync(specifier: string, parent: string): string;
  Transpiler: new (options: { readonly loader: BunLoader }) => {
    scanImports(source: string): ReadonlyArray<{ readonly path: string }>;
  };
}

type BunLoader = 'js' | 'jsx' | 'ts' | 'tsx';

interface BunPluginBuild {
  onLoad(
    options: { readonly filter: RegExp },
    callback: (args: { readonly path: string }) => { contents: string; loader: BunLoader } | undefined,
  ): void;
  onResolve(
    options: { readonly filter: RegExp },
    callback: (args: { readonly path: string; readonly importer: string }) => { path: string } | undefined,
  ): void;
}

export interface BunModuleHookOptions {
  /** Whether any module runtime published a package file revision (skips resolving otherwise). */
  readonly hasPackageFileRevisions: () => boolean;
  /** The revision a package-name import of this file URL loads at, or `undefined`. */
  readonly packageFileRevision: (url: string) => string | undefined;
  /** JavaScript for a local `.tsx` / `.jsx` file, or `undefined` to let Bun transpile it. */
  readonly transpileJsx: (filePath: string, source: string, loader: 'tsx' | 'jsx') => string | undefined;
}

/** The Bun global when this process runs on Bun. */
export function bunModuleHookRuntime(): BunModuleHookRuntime | undefined {
  const bun = (globalThis as { Bun?: Partial<BunModuleHookRuntime> }).Bun;
  return typeof bun?.plugin === 'function' && typeof bun.resolveSync === 'function' && typeof bun.Transpiler === 'function'
    ? bun as BunModuleHookRuntime
    : undefined;
}

export function installBunModuleHooks(bun: BunModuleHookRuntime, options: BunModuleHookOptions): void {
  bun.plugin({
    name: 'zhin-generation-revision',
    setup(build) {
      // Modules loaded at a revision, and local JSX modules.
      build.onLoad({ filter: /(?:[?&]zhin-generation=|\.[jt]sx(?:\?|$))/u }, (args) => {
        const queryAt = args.path.indexOf('?');
        const filePath = queryAt < 0 ? args.path : args.path.slice(0, queryAt);
        const revision = queryAt < 0
          ? null
          : new URLSearchParams(args.path.slice(queryAt + 1)).get(GENERATION_PARAMETER);
        const loader = loaderFor(filePath);
        if (!loader) return undefined;
        const isJsx = loader === 'tsx' || loader === 'jsx';
        const localJsx = isJsx && !isInNodeModules(filePath);
        if (revision === null && !localJsx) return undefined;
        const raw = readFileSync(filePath, 'utf8');
        const transpiled = localJsx ? options.transpileJsx(filePath, raw, loader) : undefined;
        const contents = transpiled ?? raw;
        const contentsLoader: BunLoader = transpiled === undefined ? loader : 'js';
        if (revision === null) return { contents, loader: contentsLoader };
        const specifiers = new bun.Transpiler({ loader: contentsLoader }).scanImports(contents).map((entry) => entry.path);
        return { contents: tagLocalImportSpecifiers(contents, specifiers, revision), loader: contentsLoader };
      });
      // Package-name imports of files a module runtime published a revision for.
      build.onResolve({ filter: /^(?![./#]|[a-z]+:)/u }, (args) => {
        if (!options.hasPackageFileRevisions()) return undefined;
        if (!args.importer || !isAbsolute(stripQuery(args.importer))) return undefined;
        let resolved: string;
        try {
          resolved = bun.resolveSync(args.path, dirname(stripQuery(args.importer)));
        } catch {
          return undefined;
        }
        if (!isAbsolute(resolved)) return undefined;
        const revision = options.packageFileRevision(pathToFileURL(resolved).href);
        return revision === undefined ? undefined : { path: withRevision(resolved, revision) };
      });
    },
  });
}

/**
 * Appends `zhin-generation=<revision>` to every local import specifier in `source` (`./`, `../`,
 * absolute paths and `file:` URLs) that appears in `specifiers`, in static imports, re-exports
 * and dynamic `import()` with a string literal. Package-name and `#` imports are left alone.
 */
export function tagLocalImportSpecifiers(source: string, specifiers: readonly string[], revision: string): string {
  let result = source;
  for (const specifier of new Set(specifiers)) {
    if (!isLocalImportSpecifier(specifier) || hasRevision(specifier)) continue;
    const pattern = new RegExp(`(\\bfrom\\s*|\\bimport\\s*(?:\\(\\s*)?)(['"])${escapeRegExp(specifier)}\\2`, 'gu');
    const tagged = withRevision(specifier, revision);
    result = result.replace(pattern, (_match, prefix: string, quote: string) => `${prefix}${quote}${tagged}${quote}`);
  }
  return result;
}

function isLocalImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('./')
    || specifier.startsWith('../')
    || specifier.startsWith('file:')
    || isAbsolute(specifier);
}

function hasRevision(specifier: string): boolean {
  return new RegExp(`[?&]${GENERATION_PARAMETER}=`, 'u').test(specifier);
}

function withRevision(specifier: string, revision: string): string {
  const hashAt = specifier.indexOf('#');
  const base = hashAt < 0 ? specifier : specifier.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : specifier.slice(hashAt);
  return `${base}${base.includes('?') ? '&' : '?'}${GENERATION_PARAMETER}=${encodeURIComponent(revision)}${hash}`;
}

function stripQuery(path: string): string {
  const queryAt = path.indexOf('?');
  return queryAt < 0 ? path : path.slice(0, queryAt);
}

function loaderFor(filePath: string): BunLoader | undefined {
  if (/\.tsx$/u.test(filePath)) return 'tsx';
  if (/\.jsx$/u.test(filePath)) return 'jsx';
  if (/\.[cm]?ts$/u.test(filePath)) return 'ts';
  if (/\.[cm]?js$/u.test(filePath)) return 'js';
  return undefined;
}

function isInNodeModules(filePath: string): boolean {
  return filePath.split(/[\\/]/u).includes('node_modules');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

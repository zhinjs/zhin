import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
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
 *   at a revision therefore rewrites its own local and `#` static import specifiers to carry that
 *   revision, and routes its dynamic `import()` calls through a helper that adds it at run time.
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
  Transpiler: new (options: { readonly loader: BunLoader; readonly tsconfig?: string }) => {
    scanImports(source: string): ReadonlyArray<{ readonly path: string }>;
    transformSync(source: string): string;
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
    callback: (args: { readonly path: string; readonly importer: string; readonly kind?: string }) => { path: string } | undefined,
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
        const jsx = localJsx ? options.transpileJsx(filePath, raw, loader) : undefined;
        if (revision === null) return jsx === undefined ? undefined : { contents: jsx, loader: 'js' };
        // Dynamic imports are routed by rewriting `import(`; in TypeScript that text can also be
        // a type (`typeof import('./x.js')`), so such a module is stripped of its types first.
        // Others keep their source, so Bun keeps their line numbers.
        // A hashbang line becomes a comment: Bun's transpiler API rejects it.
        let contents = (jsx ?? raw).replace(/^#!/u, '//');
        let contentsLoader: BunLoader = jsx === undefined ? loader : 'js';
        if ((contentsLoader === 'ts' || contentsLoader === 'tsx') && DYNAMIC_IMPORT.test(contents)) {
          const tsconfig = nearestTsconfig(filePath);
          contents = new bun.Transpiler({ loader: contentsLoader, ...(tsconfig === undefined ? {} : { tsconfig }) })
            .transformSync(contents);
          contentsLoader = 'js';
        }
        const imports = new bun.Transpiler({ loader: contentsLoader }).scanImports(contents);
        const resolveSubpath = (specifier: string): string | undefined => {
          try {
            const resolved = bun.resolveSync(specifier, dirname(filePath));
            return isAbsolute(resolved) ? pathToFileURL(resolved).href : undefined;
          } catch {
            return undefined;
          }
        };
        // `scanImports` does not report an `import()` whose specifier is computed, so every dynamic
        // import is routed, whatever its specifier.
        const tagged = tagLocalImportSpecifiers(contents, imports.map((entry) => entry.path), revision, resolveSubpath);
        return { contents: routeDynamicImports(tagged, revision), loader: contentsLoader };
      });
      // Package-name imports of files a module runtime published a revision for.
      build.onResolve({ filter: /^(?![./#]|[a-zA-Z]+:)/u }, (args) => {
        // `require()` is left alone, as the Node hooks leave it alone.
        if (args.kind === 'require-call' || args.kind === 'require-resolve') return undefined;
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
 * Gives the local static imports in `source` (`import … from`, `export … from`, side-effect
 * `import '…'`) of the specifiers in `specifiers` the revision `revision`, as the Node resolve
 * hook does for a module loaded at a revision: `./`, `../`, absolute paths and `file:` URLs get
 * `zhin-generation=<revision>`; a `#` subpath import is replaced by the `file:` URL
 * `resolveSubpath` returns for it, with the revision. Package-name imports are left alone, and so
 * are dynamic imports ({@link routeDynamicImports}).
 */
export function tagLocalImportSpecifiers(
  source: string,
  specifiers: readonly string[],
  revision: string,
  resolveSubpath: (specifier: string) => string | undefined = () => undefined,
): string {
  let result = source;
  for (const specifier of new Set(specifiers)) {
    let tagged: string | undefined;
    if (isLocalImportSpecifier(specifier)) tagged = withRevision(specifier, revision);
    else if (specifier.startsWith('#')) {
      const url = resolveSubpath(specifier);
      tagged = url?.startsWith('file:') ? withRevision(url, revision) : undefined;
    }
    if (tagged === undefined || tagged === specifier) continue;
    const pattern = new RegExp(`(\\bfrom\\s*|\\bimport\\s*)(['"])${escapeRegExp(specifier)}\\2`, 'gu');
    result = result.replace(pattern, (_match, prefix: string, quote: string) => `${prefix}${quote}${tagged}${quote}`);
  }
  return result;
}

const DYNAMIC_IMPORT_HELPER = '__zhinGenerationImport';
/** `import(` that is not a member call (`obj.import(`) or part of an identifier. */
const DYNAMIC_IMPORT = /(?<![.\w$])import\s*\(/u;

/**
 * Sends every dynamic `import()` of a module loaded at `revision` through a helper appended to
 * the module, which gives a local or `#` specifier the revision at run time. This covers template
 * literals and computed specifiers, which cannot be rewritten in the source. The helper is a
 * hoisted function declaration at the end, so line numbers do not move.
 */
export function routeDynamicImports(source: string, revision: string): string {
  const routed = source.replace(new RegExp(DYNAMIC_IMPORT.source, 'gu'), `${DYNAMIC_IMPORT_HELPER}(`);
  if (routed === source) return source;
  const parameter = JSON.stringify(GENERATION_PARAMETER);
  return `${routed}
;function ${DYNAMIC_IMPORT_HELPER}(specifier, options) {
  if (typeof specifier === 'string' && (specifier.startsWith('./') || specifier.startsWith('../')
    || specifier.startsWith('/') || specifier.startsWith('file:') || specifier.startsWith('#') || specifier[1] === ':')) {
    try {
      const url = new URL(import.meta.resolve(specifier));
      if (url.protocol === 'file:') {
        url.searchParams.set(${parameter}, ${JSON.stringify(revision)});
        specifier = url.href;
      }
    } catch {}
  }
  return options === undefined ? import(specifier) : import(specifier, options);
}
`;
}

function isLocalImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('./')
    || specifier.startsWith('../')
    || specifier.startsWith('file:')
    || isAbsolute(specifier);
}

function withRevision(specifier: string, revision: string): string {
  const hashAt = specifier.indexOf('#', specifier.startsWith('file:') ? 0 : 1);
  const base = hashAt < 0 ? specifier : specifier.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : specifier.slice(hashAt);
  const value = `${GENERATION_PARAMETER}=${encodeURIComponent(revision)}`;
  const existing = new RegExp(`([?&])${GENERATION_PARAMETER}=[^&]*`, 'u');
  if (existing.test(base)) return `${base.replace(existing, `$1${value}`)}${hash}`;
  return `${base}${base.includes('?') ? '&' : '?'}${value}${hash}`;
}

const tsconfigByDirectory = new Map<string, string | undefined>();

/** The text of the nearest `tsconfig.json` above `filePath` (Bun's transpiler reads it). */
function nearestTsconfig(filePath: string): string | undefined {
  const directories: string[] = [];
  let directory = dirname(filePath);
  let found: string | undefined;
  for (;;) {
    if (tsconfigByDirectory.has(directory)) {
      found = tsconfigByDirectory.get(directory);
      break;
    }
    directories.push(directory);
    try {
      found = readFileSync(join(directory, 'tsconfig.json'), 'utf8');
      break;
    } catch {
      // No tsconfig.json here.
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  for (const visited of directories) tsconfigByDirectory.set(visited, found);
  return found;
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

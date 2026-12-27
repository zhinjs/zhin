import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { currentRuntime } from '@zhin.js/kernel/js-runtime';
import { cachedTranspile, cachedTypeStrip, compilerResolutionBases, isTranspileCacheEnabled } from './transpile-cache.js';

interface ResolveResult {
  readonly url: string;
  readonly shortCircuit?: boolean;
  readonly format?: string;
}

interface HookContext {
  readonly parentURL?: string;
  readonly conditions?: readonly string[];
}

/**
 * ESM resolve hook: when a relative/absolute `.js` specifier fails and a
 * sibling `.ts` / `.tsx` exists, rewrite to that source file.
 *
 * Needed for Plugin Runtime on Node 22.6–22.17 with `--experimental-strip-types`:
 * TypeScript authoring uses `.js` import suffixes, but strip-types does not
 * remap missing `.js` → `.ts` the way `tsc`/tsx do.
 *
 * This asynchronous form serves `module.register()` (fallback when `module.registerHooks()` is
 * missing); {@link resolveSync} is the same hook for `module.registerHooks()`.
 */
export async function resolve(
  specifier: string,
  context: HookContext,
  nextResolve: (specifier: string, context: HookContext) => Promise<ResolveResult>,
): Promise<ResolveResult> {
  let resolved: ResolveResult;
  try {
    resolved = await nextResolve(specifier, context);
  } catch (error) {
    if (!shouldTryTypeScript(specifier, error)) throw error;
    const candidate = firstExistingTypeScript(specifier, context.parentURL);
    if (!candidate) throw error;
    resolved = await nextResolve(candidate, context);
  }
  return inheritGenerationRevision(specifier, context.parentURL, resolved);
}

/**
 * Synchronous resolve hook for `module.registerHooks()`. It runs on the importing thread, so no
 * import waits on a round trip to a loader thread. `require()` is left alone, as the
 * `module.register()` hooks never saw it either.
 */
function resolveSync(
  specifier: string,
  context: HookContext,
  nextResolve: (specifier: string, context?: HookContext) => ResolveResult,
): ResolveResult {
  if (!isImportContext(context)) return nextResolve(specifier, context);
  let resolved: ResolveResult;
  try {
    resolved = nextResolve(specifier, context);
  } catch (error) {
    if (!shouldTryTypeScript(specifier, error)) throw error;
    const candidate = firstExistingTypeScript(specifier, context.parentURL);
    if (!candidate) throw error;
    resolved = nextResolve(candidate, context);
  }
  return inheritGenerationRevision(specifier, context.parentURL, resolved);
}

/** Hooks without conditions (direct calls, tests) count as `import`. */
function isImportContext(context: { readonly conditions?: readonly string[] }): boolean {
  return !Array.isArray(context.conditions) || context.conditions.includes('import');
}

interface LoadResult {
  readonly format: string;
  readonly source?: string | ArrayBuffer | Uint8Array;
  readonly shortCircuit?: boolean;
}

interface LoadContext {
  readonly format?: string | null;
  readonly conditions?: readonly string[];
  readonly importAttributes?: Record<string, string>;
}

/**
 * ESM load hook: transpiles local `.tsx` / `.jsx` modules outside `node_modules`
 * directly in the shared module graph, avoiding `tsx/esm/api` namespace cloning
 * (`?tsx-namespace=...`) that duplicates hundreds of `node_modules` scripts and
 * appends large inline base64 source maps to already-compiled `.js` files.
 *
 * Asynchronous form for `module.register()`; {@link loadSync} serves `module.registerHooks()`.
 */
export async function load(
  url: string,
  context: LoadContext,
  nextLoad: (url: string, context: LoadContext) => Promise<LoadResult>,
): Promise<LoadResult> {
  return transpiledJsxModule(url) ?? compiledTypeScriptModule(url, context) ?? nextLoad(url, context);
}

function loadSync(
  url: string,
  context: LoadContext,
  nextLoad: (url: string, context?: LoadContext) => LoadResult,
): LoadResult {
  if (!isImportContext(context)) return nextLoad(url, context);
  return transpiledJsxModule(url) ?? compiledTypeScriptModule(url, context) ?? strippedTypeScriptModule(url, context) ?? nextLoad(url, context);
}

/** The transpiled module for a local `.tsx` / `.jsx` URL, or `undefined` to defer to the next hook. */
function transpiledJsxModule(url: string): LoadResult | undefined {
  const filePath = localSourcePath(url, /\.[jt]sx$/u);
  if (filePath === undefined) return undefined;
  const raw = readFileSync(filePath, 'utf8');
  const transpiled = transpileJsxSource(filePath, raw, filePath.endsWith('.tsx') ? 'tsx' : 'jsx');
  if (transpiled === undefined) return undefined;
  return {
    format: 'module',
    source: transpiled,
    shortCircuit: true,
  };
}

/**
 * A local ES module in `.ts` / `.mts` with its types stripped through the transpile cache, or
 * `undefined` to let Node load it (cache off, CommonJS, or a syntax error, which Node reports).
 */
function strippedTypeScriptModule(url: string, context: LoadContext): LoadResult | undefined {
  if (!isTranspileCacheEnabled() || context.format !== 'module-typescript') return undefined;
  const filePath = localSourcePath(url, /\.m?ts$/u);
  if (filePath === undefined) return undefined;
  let source: string | undefined;
  try {
    const raw = readFileSync(filePath, 'utf8');
    source = cachedTypeStrip(filePath, raw);
  } catch {
    return undefined;
  }
  return source === undefined ? undefined : { format: 'module', source, shortCircuit: true };
}

/** TypeScript that stripping types may not load ({@link needsCompiler}): compiled with esbuild if the project has it. */
function compiledTypeScriptModule(url: string, context: LoadContext): LoadResult | undefined {
  if (context.format !== 'module-typescript') return undefined;
  const filePath = localSourcePath(url, /\.m?ts$/u);
  if (filePath === undefined || !needsCompiler(filePath) || !loadEsbuildFor(filePath)) return undefined;
  return { format: 'module', source: transpileSource(filePath, readFileSync(filePath, 'utf8'))!, shortCircuit: true };
}

/** JavaScript of a local source as the load hook serves it, or `undefined` when nothing here can compile it. */
export function transpileSource(filePath: string, source: string): string | undefined {
  if (/\.[jt]sx$/u.test(filePath)) return transpileJsxSource(filePath, source, filePath.endsWith('.tsx') ? 'tsx' : 'jsx');
  const esbuild = needsCompiler(filePath) ? loadEsbuildFor(filePath) : null;
  if (esbuild === null) return isStripTypesCompatible(filePath) ? cachedTypeStrip(filePath, source) : undefined;
  return cachedTranspile(filePath, source, JSON.stringify(['ts', jsxCompilerIdentity(filePath)]), () => (
    esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node22', sourcemap: false, sourcefile: filePath }).code
  ));
}

/** File path of a `file:` URL that matches `extension` and lies outside `node_modules`. */
function localSourcePath(url: string, extension: RegExp): string | undefined {
  if (!url.startsWith('file:')) return undefined;
  let filePath: string;
  try {
    const parsed = new URL(url);
    if (!extension.test(parsed.pathname)) return undefined;
    filePath = fileURLToPath(parsed);
  } catch {
    return undefined;
  }
  return filePath.split(/[\\/]/u).includes('node_modules') ? undefined : filePath;
}

interface EsbuildTransformModule {
  transformSync(
    input: string,
    options: Record<string, unknown>,
  ): { readonly code: string };
}

interface JsxTranspileConfig {
  readonly mode: 'automatic' | 'transform';
  readonly jsxImportSource: string;
  readonly jsxFactory?: string;
  readonly jsxFragment?: string;
}

let cachedEsbuild: EsbuildTransformModule | null | undefined;
const jsxConfigCache = new Map<string, JsxTranspileConfig>();

function loadEsbuildFor(filePath: string): EsbuildTransformModule | null {
  if (cachedEsbuild !== undefined) return cachedEsbuild;
  cachedEsbuild = null;
  for (const base of esbuildResolutionBases(filePath)) {
    try {
      const esbuild = createRequire(base)('esbuild') as Partial<EsbuildTransformModule>;
      if (typeof esbuild.transformSync === 'function') {
        cachedEsbuild = esbuild as EsbuildTransformModule;
        break;
      }
    } catch {
      // Try next resolution base.
    }
  }
  return cachedEsbuild;
}

function esbuildResolutionBases(filePath: string): readonly string[] {
  return [filePath, join(process.cwd(), 'package.json'), import.meta.url, ...compilerResolutionBases()];
}

let cachedCompilerIdentity: string | undefined;

/** Name and version of the compiler {@link compileJsxSource} would use, without loading it. */
function jsxCompilerIdentity(filePath: string): string {
  if (!isTranspileCacheEnabled()) return '';
  if (cachedCompilerIdentity !== undefined) return cachedCompilerIdentity;
  const candidates = [
    ...esbuildResolutionBases(filePath).map((base) => ['esbuild', base] as const),
    ['typescript', filePath] as const,
  ];
  cachedCompilerIdentity = '';
  for (const [name, base] of candidates) {
    try {
      const manifest = createRequire(base).resolve(`${name}/package.json`);
      cachedCompilerIdentity = `${name}@${(JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version}`;
      break;
    } catch {
      // Try the next one.
    }
  }
  return cachedCompilerIdentity;
}

function resolveJsxConfig(filePath: string, source: string): JsxTranspileConfig {
  const pragmaImport = source.match(/@jsxImportSource\s+([^\s*]+)/u)?.[1];
  const pragmaFactory = source.match(/@jsx\s+([^\s*]+)/u)?.[1];
  const pragmaFrag = source.match(/@jsxFrag\s+([^\s*]+)/u)?.[1];
  if (pragmaImport) return { mode: 'automatic', jsxImportSource: pragmaImport };
  if (pragmaFactory) {
    return {
      mode: 'transform',
      jsxImportSource: 'zhin.js',
      jsxFactory: pragmaFactory,
      ...(pragmaFrag ? { jsxFragment: pragmaFrag } : {}),
    };
  }
  const dir = dirname(filePath);
  const cached = jsxConfigCache.get(dir);
  if (cached !== undefined) return cached;
  let current = dir;
  while (true) {
    const candidate = join(current, 'tsconfig.json');
    try {
      const text = readFileSync(candidate, 'utf8');
      const jsxMode = text.match(/"jsx"\s*:\s*"([^"]+)"/u)?.[1];
      const jsxImportSource = text.match(/"jsxImportSource"\s*:\s*"([^"]+)"/u)?.[1];
      const jsxFactory = text.match(/"jsxFactory"\s*:\s*"([^"]+)"/u)?.[1];
      const jsxFragment = text.match(/"jsxFragmentFactory"\s*:\s*"([^"]+)"/u)?.[1];
      if (jsxMode || jsxImportSource || jsxFactory || jsxFragment) {
        const config: JsxTranspileConfig = jsxMode === 'react' || (jsxFactory && !jsxImportSource)
          ? {
            mode: 'transform',
            jsxImportSource: 'zhin.js',
            ...(jsxFactory ? { jsxFactory } : {}),
            ...(jsxFragment ? { jsxFragment } : {}),
          }
          : {
            mode: 'automatic',
            jsxImportSource: jsxImportSource ?? 'zhin.js',
          };
        jsxConfigCache.set(dir, config);
        return config;
      }
      if (!/"extends"\s*:/u.test(text)) break;
    } catch {
      // No tsconfig.json at this level.
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const fallback: JsxTranspileConfig = { mode: 'automatic', jsxImportSource: 'zhin.js' };
  jsxConfigCache.set(dir, fallback);
  return fallback;
}

function transpileJsxSource(
  filePath: string,
  source: string,
  loader: 'tsx' | 'jsx',
): string | undefined {
  const jsxConfig = resolveJsxConfig(filePath, source);
  return cachedTranspile(filePath, source, JSON.stringify([loader, jsxConfig, jsxCompilerIdentity(filePath)]), () => (
    compileJsxSource(filePath, source, loader, jsxConfig)
  ));
}

function compileJsxSource(
  filePath: string,
  source: string,
  loader: 'tsx' | 'jsx',
  jsxConfig: JsxTranspileConfig,
): string | undefined {
  const esbuild = loadEsbuildFor(filePath);
  if (esbuild) {
    const result = esbuild.transformSync(source, {
      loader,
      format: 'esm',
      target: 'node22',
      jsx: jsxConfig.mode,
      ...(jsxConfig.mode === 'automatic'
        ? { jsxImportSource: jsxConfig.jsxImportSource }
        : {
          ...(jsxConfig.jsxFactory ? { jsxFactory: jsxConfig.jsxFactory } : {}),
          ...(jsxConfig.jsxFragment ? { jsxFragment: jsxConfig.jsxFragment } : {}),
        }),
      sourcemap: false,
      sourcefile: filePath,
    });
    return result.code;
  }
  try {
    const compiler = createRequire(filePath)('typescript') as {
      transpileModule?: (input: string, options: Record<string, unknown>) => { outputText: string };
      ModuleKind: { ESNext: number };
      ScriptTarget: { ES2022: number };
      JsxEmit: { React: number; ReactJSX: number };
    };
    if (typeof compiler?.transpileModule === 'function') {
      return compiler.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: compiler.ModuleKind.ESNext,
          target: compiler.ScriptTarget.ES2022,
          jsx: jsxConfig.mode === 'transform' ? compiler.JsxEmit.React : compiler.JsxEmit.ReactJSX,
          ...(jsxConfig.mode === 'automatic'
            ? { jsxImportSource: jsxConfig.jsxImportSource }
            : {
              ...(jsxConfig.jsxFactory ? { jsxFactory: jsxConfig.jsxFactory } : {}),
              ...(jsxConfig.jsxFragment ? { jsxFragmentFactory: jsxConfig.jsxFragment } : {}),
            }),
        },
      }).outputText;
    }
  } catch {
    // Fall back to nextLoad when neither esbuild nor typescript is resolvable.
  }
  return undefined;
}

let registered = false;

/**
 * Register once for the current process (safe to call from CLI / RootHost).
 *
 * The runtime adapter (`@zhin.js/kernel/js-runtime`) applies the hooks: Node prefers the synchronous
 * in-thread `module.registerHooks()` ({@link resolveSync} / {@link loadSync}) and falls back to
 * `module.register()` of this module ({@link resolve} / {@link load}), whose loader thread cannot
 * see revisions published here, so package-name imports keep one shared instance there (#1250 HMR
 * degrades, the TypeScript remap stays). Bun applies the same revisions and JSX settings with a
 * `Bun.plugin()`.
 */
export function ensureTypeScriptSpecifierRemap(): void {
  if (registered) return;
  registered = true;
  currentRuntime().installModuleHooks({
    nodeSyncHooks: { resolve: resolveSync, load: loadSync },
    nodeAsyncHooksUrl: import.meta.url.includes('/_chunks/')
      ? new URL('../typescript-specifier-remap.js', import.meta.url).href
      : import.meta.url,
    hasPackageFileRevisions: () => fileRevisionsByOwner.size > 0,
    packageFileRevision,
    transpileJsx: transpileJsxSource,
  });
}

/**
 * Records the revision at which files of revisionable packages were invalidated (#1250). A
 * package-name import of such a file loads it at that revision, so every importer shares one
 * instance per change; files that never changed keep their unrevisioned shared instance. The
 * hooks run on this thread, so the revisions apply before the returned promise settles.
 */
export function publishPackageFileRevisions(
  owner: string,
  revisions: ReadonlyArray<readonly [file: string, revision: string]>,
): Promise<void> {
  applyControlMessage({ owner, revisions: revisions.map(([file, revision]) => [file, revision] as const) });
  return Promise.resolve();
}

/** Replaces the revisionable package roots one module runtime owns. */
export function publishRevisionablePackageRoots(owner: string, roots: readonly string[]): Promise<void> {
  applyControlMessage({ owner, roots: [...roots] });
  return Promise.resolve();
}

/** Revisionable package roots by owning module runtime. */
const revisionableRootsByOwner = new Map<string, readonly string[]>();
/** Invalidated revisionable package files and their latest revision, by owner. */
const fileRevisionsByOwner = new Map<string, Map<string, string>>();

interface ControlMessage {
  readonly owner?: string;
  readonly roots?: readonly string[];
  readonly revisions?: ReadonlyArray<readonly [string, string]>;
}

/** Applies a revision update to the hook state. */
function applyControlMessage(message: ControlMessage): void {
  if (typeof message?.owner !== 'string') return;
  if (Array.isArray(message.roots)) {
    if (message.roots.length === 0) {
      revisionableRootsByOwner.delete(message.owner);
      fileRevisionsByOwner.delete(message.owner);
    } else {
      const nextRoots = Object.freeze([...message.roots]);
      revisionableRootsByOwner.set(message.owner, nextRoots);
      const existingRevisions = fileRevisionsByOwner.get(message.owner);
      if (existingRevisions) {
        for (const filePath of existingRevisions.keys()) {
          if (!nextRoots.some((root) => isWithin(root, filePath))) {
            existingRevisions.delete(filePath);
          }
        }
        if (existingRevisions.size === 0) fileRevisionsByOwner.delete(message.owner);
      }
    }
  }
  if (Array.isArray(message.revisions)) {
    const revisions = fileRevisionsByOwner.get(message.owner) ?? new Map<string, string>();
    for (const entry of message.revisions) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') {
        revisions.set(entry[0], entry[1]);
      }
    }
    fileRevisionsByOwner.set(message.owner, revisions);
  }
}

/**
 * The revision a package-name import of this file loads at: the latest revision its module
 * runtime invalidated it at, while it lies in a revisionable root of that runtime. `undefined`
 * keeps the one shared, unrevisioned instance.
 */
function packageFileRevision(url: string): string | undefined {
  if (fileRevisionsByOwner.size === 0) return undefined;
  let path: string;
  try {
    path = fileURLToPath(url);
  } catch {
    return undefined;
  }
  if (path.split(/[\\/]/u).includes('node_modules')) return undefined;
  let latest: string | undefined;
  for (const [owner, revisions] of fileRevisionsByOwner) {
    const revision = revisions.get(path);
    if (revision === undefined) continue;
    const roots = revisionableRootsByOwner.get(owner) ?? [];
    if (!roots.some((root) => isWithin(root, path))) continue;
    if (latest === undefined || Number(revision) > Number(latest)) latest = revision;
  }
  return latest;
}

function isWithin(root: string, path: string): boolean {
  const child = relative(root, path);
  return child === '' || (!child.startsWith('..') && !isAbsolute(child));
}

function shouldTryTypeScript(specifier: string, error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'ERR_MODULE_NOT_FOUND') {
    return false;
  }
  if (specifier.startsWith('node:') || specifier.startsWith('data:')) return false;
  return /\.[cm]?js$/u.test(specifier) || specifier.endsWith('.jsx');
}

function inheritGenerationRevision(
  specifier: string,
  parentURL: string | undefined,
  resolved: ResolveResult,
): ResolveResult {
  if (!resolved.url.startsWith('file:')) return resolved;
  if (!isLocalSpecifier(specifier)) {
    // A package-name import of a mounted local Plugin package file loads the revision of its
    // latest change (#1250): importers that reload share one fresh instance, and a package that
    // did not change keeps its one shared instance (no re-run of top-level side effects).
    // Other package-name imports always keep one shared instance (framework identity).
    const revision = packageFileRevision(resolved.url);
    if (revision === undefined) return resolved;
    const url = new URL(resolved.url);
    url.searchParams.set('zhin-generation', revision);
    return { ...resolved, url: url.href };
  }
  if (!parentURL) return resolved;
  const revision = generationRevision(parentURL);
  if (revision === undefined) return resolved;
  const url = new URL(resolved.url);
  url.searchParams.set('zhin-generation', revision);
  return { ...resolved, url: url.href };
}

function generationRevision(url: string): string | undefined {
  try {
    return new URL(url).searchParams.get('zhin-generation') ?? undefined;
  } catch {
    return undefined;
  }
}

function isLocalSpecifier(specifier: string): boolean {
  return specifier.startsWith('.')
    || specifier.startsWith('#')
    || specifier.startsWith('file:')
    || isAbsolute(specifier);
}

function firstExistingTypeScript(
  specifier: string,
  parentURL: string | undefined,
): string | undefined {
  const resolvedJs = resolveAgainstParent(specifier, parentURL);
  if (!resolvedJs) return undefined;

  const tsCandidate = existingSourceOf(resolvedJs);
  // Prefer a build that is up to date: it needs no compiler, and Node's type stripping rejects some
  // TypeScript (enums, parameter properties). The choice is made for the whole package, because a
  // compiled file imports its compiled siblings: an unchanged `index` would bring in a stale `shared`.
  const libCandidate = compiledLibPath(resolvedJs);
  if (libCandidate && fileMtimeMs(libCandidate) !== undefined
    && (tsCandidate === undefined
      || !(usesPackageSource(resolvedJs, tsCandidate, parentURL) || isLoadableChange(tsCandidate, libCandidate)))) {
    return pathToFileURL(libCandidate).href;
  }
  return tsCandidate ? pathToFileURL(tsCandidate).href : undefined;
}

/** The TypeScript file a missing `.js` / `.jsx` path was written for. */
function existingSourceOf(jsPath: string): string | undefined {
  for (const base of [jsPath.replace(/\.jsx$/u, ''), jsPath.replace(/\.[cm]?js$/u, '')]) {
    for (const extension of ['.ts', '.tsx', '.mts', '.cts'] as const) {
      if (fileMtimeMs(`${base}${extension}`) !== undefined) return `${base}${extension}`;
    }
  }
  return undefined;
}

function isCiEnvironment(): boolean {
  const ci = process.env.CI;
  return Boolean(ci && ci !== 'false' && ci !== '0');
}

/** Latest decision per `src/` directory, with the module revision it was made for. */
const packageSourceDecisions = new Map<string, { readonly revision: string; readonly source: boolean }>();

/** Whether a package that has a build loads from `src/`: some source changed after it was compiled. */
function usesPackageSource(jsPath: string, tsPath: string, parentURL: string | undefined): boolean {
  if (isCiEnvironment() || jsPath.split(sep).includes('node_modules')) return false;
  const sourceRoot = jsPath.slice(0, jsPath.lastIndexOf(`${sep}src${sep}`) + `${sep}src`.length);
  // One reload imports many files at one revision; a later edit comes with a new one.
  const revision = parentURL === undefined ? undefined : generationRevision(parentURL);
  const known = packageSourceDecisions.get(sourceRoot);
  if (known && known.revision === revision) return known.source;
  const stale = staleSources(sourceRoot);
  // A package that has a build was written for a compiler, so only one can load all of its sources.
  // Decorators keep the build: which kind they are, and their metadata, is up to the package's tsconfig.
  const source = stale.length > 0 && loadEsbuildFor(tsPath) !== null && !sourceFiles(sourceRoot).some(usesDecorators);
  if (stale.length > 0 && !source) {
    process.emitWarning(`${stale[0]} is newer than its build; build the package again, or parts of it stay as they were.`,
      { type: 'ZhinModuleRuntimeWarning', code: 'ZHIN_STALE_PLUGIN_BUILD' });
  }
  if (revision !== undefined) packageSourceDecisions.set(sourceRoot, { revision, source });
  return source;
}

/** When the package as a whole keeps its build: a changed file that loads on its own. */
function isLoadableChange(tsPath: string, libPath: string): boolean {
  if (isCiEnvironment() || tsPath.split(sep).includes('node_modules')) return false;
  const changed = fileMtimeMs(tsPath);
  const built = fileMtimeMs(libPath);
  return changed !== undefined && built !== undefined && changed > built
    && (isStripTypesCompatible(tsPath) || (!usesDecorators(tsPath) && loadEsbuildFor(tsPath) !== null));
}

/** Sources changed after the file they were compiled to. */
function staleSources(sourceRoot: string): readonly string[] {
  return sourceFiles(sourceRoot).filter((file) => {
    const compiled = compiledLibPath(file.replace(/\.([cm]?)tsx?$/u, '.$1js'));
    const built = compiled === undefined ? undefined : fileMtimeMs(compiled);
    const changed = fileMtimeMs(file);
    return built !== undefined && changed !== undefined && changed > built;
  });
}

function sourceFiles(directory: string): readonly string[] {
  try {
    return readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /(?<!\.d)\.[cm]?tsx?$/u.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

/**
 * Whether the file goes through the compiler when there is one: its syntax demands it, or its package
 * has a build. Such a package may import a type without `type`, which only a compiler removes.
 */
function needsCompiler(tsPath: string): boolean {
  if (!isStripTypesCompatible(tsPath)) return true;
  const index = tsPath.lastIndexOf(`${sep}src${sep}`);
  if (index < 0) return false;
  // `/usr/src/app` has a `lib` beside its `src` as well, but is no package.
  const packageRoot = tsPath.slice(0, index);
  return fileMtimeMs(join(packageRoot, 'lib')) !== undefined && fileMtimeMs(join(packageRoot, 'package.json')) !== undefined;
}

function usesDecorators(tsPath: string): boolean {
  try {
    return DECORATOR.test(readFileSync(tsPath, 'utf8'));
  } catch {
    return false;
  }
}

const DECORATOR = /^[ \t]*@[A-Za-z_$][\w$.]*[ \t]*(?:\(|\r?$|[A-Za-z_$])|\bconstructor\s*\([^{]*?@[A-Za-z_$]/mu;

/** Whether Node can load the file by only stripping its types. */
function isStripTypesCompatible(tsPath: string): boolean {
  if (tsPath.endsWith('.tsx')) return false;
  try {
    const source = readFileSync(tsPath, 'utf8');
    if (/(?:^|[\s;{}])(?:export\s+)?(?:const\s+)?enum\s+[A-Za-z_$]/u.test(source)) return false;
    if (/(?:^|[\s;{}])(?:export\s+)?namespace\s+[A-Za-z_$]/u.test(source)) return false;
    if (hasParameterProperty(source)) return false;
    if (DECORATOR.test(source)) return false;
    return true;
  } catch {
    return false;
  }
}

/** `constructor(private name: string)`: the modifier sits right at the start of one of the parameters. */
function hasParameterProperty(source: string): boolean {
  for (const match of source.matchAll(/\bconstructor\s*\(/gu)) {
    if (/(?:^|,)\s*(?:private|protected|public|readonly|override)\s/u.test(parameterList(source, match.index + match[0].length))) return true;
  }
  return false;
}

/** Text from `start` to the closing parenthesis, without comments, strings and anything nested in brackets. */
function parameterList(source: string, start: number): string {
  const token = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|[\s\S]/gu;
  token.lastIndex = start;
  let depth = 0;
  let list = '';
  for (let match = token.exec(source); match; match = token.exec(source)) {
    const text = match[0];
    if (text.length > 1) continue;
    if (/[([{]/u.test(text)) depth += 1;
    else if (/[)\]}]/u.test(text)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0) list += text;
  }
  return list;
}

function compiledLibPath(sourceJsPath: string): string | undefined {
  const marker = `${sep}src${sep}`;
  const index = sourceJsPath.lastIndexOf(marker);
  if (index < 0) return undefined;
  return `${sourceJsPath.slice(0, index)}${sep}lib${sep}${sourceJsPath.slice(index + marker.length)}`;
}

function resolveAgainstParent(specifier: string, parentURL: string | undefined): string | undefined {
  try {
    if (specifier.startsWith('file:')) return fileURLToPath(specifier);
    if (!parentURL) return undefined;
    return fileURLToPath(new URL(specifier, parentURL));
  } catch {
    return undefined;
  }
}

function fileMtimeMs(path: string): number | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false })?.mtimeMs;
  } catch {
    // Unreadable candidates (EACCES, ELOOP, …) count as missing, so the original error stands.
    return undefined;
  }
}

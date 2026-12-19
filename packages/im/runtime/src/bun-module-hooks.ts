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
        const contents = jsx ?? raw;
        const contentsLoader: BunLoader = jsx === undefined ? loader : 'js';
        const imports = new bun.Transpiler({ loader: contentsLoader }).scanImports(contents);
        const resolveSubpath = (specifier: string): string | undefined => {
          try {
            const resolved = bun.resolveSync(specifier, dirname(filePath));
            return isAbsolute(resolved) ? pathToFileURL(resolved).href : undefined;
          } catch {
            return undefined;
          }
        };
        const tagged = tagLocalImportSpecifiers(contents, imports.map((entry) => entry.path), revision, resolveSubpath);
        // The routing helper uses `import.meta`, which would turn a CommonJS file into ESM.
        if (filePath.endsWith('.cjs')) return { contents: tagged, loader: contentsLoader };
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
 * Gives the local import specifiers in `source` that appear in `specifiers` the revision
 * `revision`, as the Node resolve hook does for a module loaded at a revision: in static imports,
 * re-exports, side-effect imports and `import()` with a string literal, local specifiers (`.`,
 * `..`, `./`, `../`, absolute paths, `file:` URLs) get `zhin-generation=<revision>`, and a `#`
 * subpath import is replaced by the `file:` URL `resolveSubpath` returns for it, with the
 * revision. Package-name imports are left alone; occurrences inside strings, comments and regular
 * expressions too. A computed `import()` is left to {@link routeDynamicImports}.
 */
export function tagLocalImportSpecifiers(
  source: string,
  specifiers: readonly string[],
  revision: string,
  resolveSubpath: (specifier: string) => string | undefined = () => undefined,
): string {
  const code = maskNonCode(source);
  const replacements: Replacement[] = [];
  for (const specifier of new Set(specifiers)) {
    let tagged: string | undefined;
    if (isLocalImportSpecifier(specifier)) tagged = withRevision(specifier, revision);
    else if (specifier.startsWith('#')) {
      const url = resolveSubpath(specifier);
      tagged = url?.startsWith('file:') ? withRevision(url, revision) : undefined;
    }
    if (tagged === undefined || tagged === specifier) continue;
    // `(?<![.\\w$#])`: not `loader.import('./x')`; comments may sit between `(` and the string.
    const pattern = new RegExp(
      `(\\bfrom\\s*|(?<![.\\w$#])import\\s*(?:\\(\\s*(?:/\\*[\\s\\S]*?\\*/\\s*)*)?)(['"\`])${escapeRegExp(specifier)}\\2`,
      'gu',
    );
    // Matched on the original text, kept only where the `from` / `import` keyword is code.
    for (const match of source.matchAll(pattern)) {
      if (code[match.index] !== source[match.index]) continue;
      const [, prefix = '', quote = ''] = match;
      replacements.push({ at: match.index, length: match[0].length, text: `${prefix}${quote}${tagged}${quote}` });
    }
  }
  return applyReplacements(source, replacements);
}

/**
 * Sends each `import()` of a module loaded at `revision` whose specifier is not a string literal
 * (a template with substitutions, a variable, any expression) through a helper appended to the
 * module, which gives a local or `#` specifier the revision at run time. String-literal imports
 * are tagged in the source by {@link tagLocalImportSpecifiers}; TypeScript `import('…')` types
 * always use a string literal, so they are never routed. Calls are found on code only (not in
 * strings, comments or regular expressions), and `obj.import(…)` and methods named `import` are
 * left alone. The helper is a hoisted function declaration at the end, so line numbers do not
 * move.
 */
export function routeDynamicImports(source: string, revision: string): string {
  const code = maskNonCode(source);
  const calls: number[] = [];
  for (const match of code.matchAll(/(?<![.\w$#])import\s*\(/gu)) {
    const open = match.index + match[0].length - 1;
    const close = matchingParenthesis(code, open);
    if (close < 0) continue;
    // `import(x) { … }` or, in TypeScript, `import(x): T { … }`: a method named `import`, not a
    // call. A call followed by `:` is the true branch of a conditional (`c ? import(a) : b`).
    const after = /^\s*([{:])/u.exec(code.slice(close + 1))?.[1];
    if (after === '{' || (after === ':' && !/\?\s*$/u.test(code.slice(0, match.index)))) continue;
    if (isStringLiteralArgument(code, open + 1, close)) continue;
    calls.push(match.index);
  }
  if (calls.length === 0) return source;
  let helper = '__zhinGenerationImport';
  while (source.includes(helper)) helper = `${helper}$`;
  const routed = applyReplacements(source, calls.map((at) => ({ at, length: 'import'.length, text: helper })));
  const parameter = JSON.stringify(GENERATION_PARAMETER);
  return `${routed}
;function ${helper}(specifier, options) {
  if (typeof specifier === 'string' && (specifier.startsWith('.') || specifier.startsWith('/')
    || specifier.startsWith('file:') || specifier.startsWith('#') || specifier[1] === ':')) {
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

/** Whether the masked argument list `code[from, to)` is one string literal (and maybe options). */
function isStringLiteralArgument(code: string, from: number, to: number): boolean {
  const argument = /^\s*(['"`])[ \n]*\1\s*(?:,|$)/u.exec(code.slice(from, to));
  return argument !== null;
}

/** The index of the `)` closing the `(` at `open` in masked code, or -1. */
function matchingParenthesis(code: string, open: number): number {
  let depth = 0;
  for (let at = open; at < code.length; at += 1) {
    const char = code[at];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

interface Replacement {
  readonly at: number;
  readonly length: number;
  readonly text: string;
}

/** Applies non-overlapping replacements given as offsets in `text`, from the end. */
function applyReplacements(text: string, replacements: readonly Replacement[]): string {
  let result = text;
  for (const replacement of [...replacements].sort((left, right) => right.at - left.at)) {
    result = `${result.slice(0, replacement.at)}${replacement.text}${result.slice(replacement.at + replacement.length)}`;
  }
  return result;
}

const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'default']);
const IDENT_CHAR = /[\w$]/u;

/**
 * `source` with the contents of strings, template text, comments and regular expressions replaced
 * by spaces (newlines kept), same length. Quotes and backticks stay, and so does the code inside
 * `${…}`, so offsets in the result are offsets in `source` and only code is left to match.
 */
export function maskNonCode(source: string): string {
  const length = source.length;
  const out = source.split('');
  const blank = (from: number, to: number) => {
    for (let at = from; at < to; at += 1) if (out[at] !== '\n') out[at] = ' ';
  };
  const templateDepths: number[] = [];
  let depth = 0;
  let index = 0;
  let regexAllowed = true;

  /** Masks template text from `from`; returns where code resumes and whether `${` opened. */
  const scanTemplate = (from: number): { end: number; open: boolean } => {
    let at = from;
    while (at < length) {
      const char = source[at];
      if (char === '\\') { at += 2; continue; }
      if (char === '`') { blank(from, at); return { end: at + 1, open: false }; }
      if (char === '$' && source[at + 1] === '{') { blank(from, at); return { end: at + 2, open: true }; }
      at += 1;
    }
    blank(from, length);
    return { end: length, open: false };
  };
  const enterTemplate = (from: number) => {
    const scanned = scanTemplate(from);
    index = scanned.end;
    if (scanned.open) {
      templateDepths.push(depth);
      depth = 0;
      regexAllowed = true;
    } else {
      regexAllowed = false;
    }
  };

  if (source.startsWith('#!')) {
    const newline = source.indexOf('\n');
    index = newline < 0 ? length : newline;
    blank(0, index);
  }
  while (index < length) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      const newline = source.indexOf('\n', index);
      const end = newline < 0 ? length : newline;
      blank(index, end);
      index = end;
      continue;
    }
    if (char === '/' && next === '*') {
      const close = source.indexOf('*/', index + 2);
      const end = close < 0 ? length : close + 2;
      blank(index, end);
      index = end;
      continue;
    }
    if (char === '\'' || char === '"') {
      let at = index + 1;
      while (at < length && source[at] !== char && source[at] !== '\n') at += source[at] === '\\' ? 2 : 1;
      blank(index + 1, Math.min(at, length));
      index = Math.min(length, at + 1);
      regexAllowed = false;
      continue;
    }
    if (char === '`') {
      enterTemplate(index + 1);
      continue;
    }
    if (char === '/' && regexAllowed) {
      let at = index + 1;
      let inClass = false;
      let closed = false;
      while (at < length && source[at] !== '\n') {
        const current = source[at];
        if (current === '\\') { at += 2; continue; }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) { closed = true; break; }
        at += 1;
      }
      if (closed) {
        blank(index + 1, at);
        at += 1;
        while (at < length && IDENT_CHAR.test(source[at]!)) at += 1;
        index = at;
        regexAllowed = false;
        continue;
      }
      index += 1;
      regexAllowed = true;
      continue;
    }
    if (IDENT_CHAR.test(char)) {
      let at = index + 1;
      while (at < length && IDENT_CHAR.test(source[at]!)) at += 1;
      regexAllowed = REGEX_KEYWORDS.has(source.slice(index, at));
      index = at;
      continue;
    }
    if (char === '{') {
      depth += 1;
      regexAllowed = true;
      index += 1;
      continue;
    }
    if (char === '}') {
      if (depth === 0 && templateDepths.length > 0) {
        depth = templateDepths.pop()!;
        enterTemplate(index + 1);
        continue;
      }
      depth = Math.max(0, depth - 1);
      regexAllowed = false;
      index += 1;
      continue;
    }
    if (char === ')' || char === ']') regexAllowed = false;
    else if (!/\s/u.test(char)) regexAllowed = true;
    index += 1;
  }
  return out.join('');
}

function isLocalImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('.')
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

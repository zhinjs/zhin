/**
 * Keeps the JavaScript of the project's own `.ts` / `.tsx` files between process starts, so an
 * instance whose sources did not change loads neither Node's type stripper (a WebAssembly build of
 * SWC) nor the TypeScript compiler, both of which stay in memory once used.
 *
 * One file per source, replaced when the source changes. The first line names what the code was
 * made from and the hash of the code itself; anything else than an exact match is a miss.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentRuntime } from '@zhin.js/kernel/js-runtime';

/** Raise it when this package transpiles the same input differently. */
const FORMAT = 1;

export interface SourceTranspilerOptions {
  /** Cache directory (inside `.zhin/`, which Agent file tools cannot write). Omit to keep nothing. */
  readonly cacheDir?: string;
  /** More module URLs or paths to resolve `esbuild` from when the project itself has none. */
  readonly resolveCompilerFrom?: readonly string[];
}

let options: SourceTranspilerOptions = {};

/** Sets how this process transpiles the project's TypeScript / JSX sources. */
export function configureSourceTranspiler(next: SourceTranspilerOptions): void {
  options = Object.freeze({ ...next });
}

export function compilerResolutionBases(): readonly string[] {
  return options.resolveCompilerFrom ?? [];
}

export function isTranspileCacheEnabled(): boolean {
  return options.cacheDir !== undefined;
}

function digest(...parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** The cached JavaScript of `source`, or the result of `transpile`, which is then cached. */
export function cachedTranspile(
  filePath: string,
  source: string,
  settings: string,
  transpile: () => string | undefined,
): string | undefined {
  const { cacheDir } = options;
  if (cacheDir === undefined) return transpile();
  const header = `//${digest(String(FORMAT), currentRuntime().version, filePath, settings, source)} `;
  const file = join(cacheDir, `${digest(filePath).slice(0, 32)}.js`);
  try {
    const cached = readFileSync(file, 'utf8');
    const start = cached.indexOf('\n') + 1;
    const code = cached.slice(start);
    if (start > 0 && cached.slice(0, start) === `${header}${digest(code)}\n`) return code;
  } catch {
    // Not cached yet.
  }
  const code = transpile();
  if (code === undefined) return undefined;
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(temporary, `${header}${digest(code)}\n${code}`);
    renameSync(temporary, file);
  } catch {
    // Best effort: an unwritable cache only costs the next start.
    try { rmSync(temporary, { force: true }); } catch { /* nothing was written */ }
  }
  return code;
}

/** The cached JavaScript of a `.ts` source with its types stripped by the runtime. */
export function cachedTypeStrip(filePath: string, source: string): string | undefined {
  return cachedTranspile(filePath, source, 'strip', () => currentRuntime().stripTypeScriptTypes(source));
}

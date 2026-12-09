/**
 * Production AOT precompiler (`zhin build --aot`): compiles project `.ts`/`.tsx`/`.mts`/`.cts`
 * sources into `.zhin/dist/*.js` using esbuild at build time so `zhin start --no-watch` runs
 * pure JavaScript without initializing Node's SWC TypeScript stripper (~25 MB) or `tsx` +
 * `esbuild --service` (~40 MB).
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';

const IGNORED_DIRS = new Set([
  '.git', '.zhin', 'node_modules', 'dist', 'lib', 'client', 'coverage', 'data', 'logs', 'tests', '__tests__',
]);

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);

export interface AotBuildResult {
  readonly outDir: string;
  readonly filesCompiled: number;
  readonly durationMs: number;
}

async function collectTsSources(root: string, dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await collectTsSources(root, join(dir, entry.name), out);
    } else if (entry.isFile()) {
      const ext = extname(entry.name);
      if (!TS_EXTENSIONS.has(ext)) continue;
      if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts') || entry.name.endsWith('.spec.ts')) continue;
      out.push(join(dir, entry.name));
    }
  }
}

function outputExtFor(ext: string): string {
  if (ext === '.mts') return '.mjs';
  if (ext === '.cts') return '.cjs';
  return '.js';
}

function loaderFor(ext: string): 'ts' | 'tsx' {
  return ext === '.tsx' ? 'tsx' : 'ts';
}

/** Compiles all project TypeScript / TSX runtime sources into `.zhin/dist/`. */
export async function buildProjectAot(projectRoot: string, options: { clean?: boolean } = {}): Promise<AotBuildResult> {
  const startedAt = Date.now();
  const root = resolve(projectRoot);
  const outDir = join(root, '.zhin', 'dist');
  if (options.clean) {
    await rm(outDir, { recursive: true, force: true });
  }
  const sources: string[] = [];
  await collectTsSources(root, root, sources);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'package.json'), '{"type":"module"}\n', 'utf8');

  if (sources.length === 0) {
    return { outDir, filesCompiled: 0, durationMs: Date.now() - startedAt };
  }

  const esbuild = await import('esbuild');
  await Promise.all(sources.map(async (sourcePath) => {
    const rel = relative(root, sourcePath);
    const ext = extname(sourcePath);
    const targetPath = join(outDir, `${rel.slice(0, -ext.length)}${outputExtFor(ext)}`);
    const code = await readFile(sourcePath, 'utf8');
    const transformed = await esbuild.transform(code, {
      loader: loaderFor(ext),
      format: ext === '.cts' ? 'cjs' : 'esm',
      target: 'node22',
      jsx: 'automatic',
      jsxImportSource: 'zhin.js',
      sourcefile: sourcePath,
    });
    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, transformed.code, 'utf8');
  }));

  return {
    outDir,
    filesCompiled: sources.length,
    durationMs: Date.now() - startedAt,
  };
}

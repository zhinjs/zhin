#!/usr/bin/env node
/**
 * Bundles a workspace package's JavaScript with esbuild (ADR 0068 方案 B / P1).
 *
 * Run from the package directory (its `build` script):
 *
 *   node ../../../scripts/bundle-package.mjs [--copy src/dir=lib/dir ...] && tsc --emitDeclarationOnly
 *
 * - Every `exports` subpath whose `import` target is `./lib/<path>.js` becomes one entry point,
 *   built from `./src/<path>.ts` (or `.tsx`). All entries go through ONE esbuild run with
 *   `splitting`, so code shared by several subpaths lands in a common chunk (`lib/_chunks/`) and
 *   module-level state (Tokens, singletons, caches) exists once — never bundle subpaths separately.
 * - Other packages stay external (`packages: 'external'`), so cross-package identity is unchanged.
 * - Dynamic `import()` of package files stays a separate chunk (esbuild's splitting default).
 * - `keepNames` keeps `Function#name` / `Class#name` when esbuild renames colliding identifiers.
 * - Source maps are written next to the output (not enabled at run time by default).
 * - `lib/` is removed first, so no stale per-file `tsc` output survives; declarations come from
 *   `tsc --emitDeclarationOnly` afterwards.
 * - `--copy from=to` copies non-code assets (e.g. Markdown prompts) into `lib/`.
 *
 * `scripts/check-bundle-integrity.mjs` verifies the result (same options via `bundleOptions()`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const BUNDLE_OUT_DIR = 'lib';
export const BUNDLE_CHUNK_DIR = '_chunks';

/** Maps each `exports` subpath with a `./lib/*.js` import target to its source file. */
export function bundleEntries(packageDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const exportsField = manifest.exports;
  if (!exportsField || typeof exportsField !== 'object') {
    throw new Error(`${manifest.name}: package.json has no exports map to bundle`);
  }
  const entries = [];
  for (const [subpath, target] of Object.entries(exportsField)) {
    const importTarget = typeof target === 'string' ? target : target?.import ?? target?.default;
    if (typeof importTarget !== 'string') continue;
    const match = /^\.\/lib\/(.+)\.js$/u.exec(importTarget);
    if (!match) continue;
    const out = match[1];
    const source = ['ts', 'tsx', 'mts']
      .map((extension) => `src/${out}.${extension}`)
      .find((candidate) => fs.existsSync(path.join(packageDir, candidate)));
    if (!source) {
      throw new Error(`${manifest.name}: exports["${subpath}"] → ${importTarget} has no source file src/${out}.ts`);
    }
    entries.push({ subpath, out, source, importTarget });
  }
  if (entries.length === 0) throw new Error(`${manifest.name}: no exports subpath points into ./lib`);
  return { name: manifest.name, entries };
}

/** esbuild options shared by the build and the integrity check. */
export function bundleOptions(packageDir, entries) {
  return {
    absWorkingDir: packageDir,
    entryPoints: entries.map((entry) => ({ in: entry.source, out: entry.out })),
    outdir: BUNDLE_OUT_DIR,
    outbase: 'src',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
    keepNames: true,
    sourcemap: true,
    sourcesContent: true,
    chunkNames: `${BUNDLE_CHUNK_DIR}/[name]-[hash]`,
    tsconfig: 'tsconfig.json',
    metafile: true,
    logLevel: 'warning',
  };
}

/** Resolves the package's own esbuild (a devDependency of the package being built). */
export async function loadEsbuild(packageDir) {
  const require = createRequire(path.join(packageDir, 'package.json'));
  return import(pathToFileURL(require.resolve('esbuild')).href);
}

function parseCopies(argv) {
  const copies = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = arg === '--copy' ? argv[++index] : arg.startsWith('--copy=') ? arg.slice('--copy='.length) : null;
    if (value === null) throw new Error(`unknown argument: ${arg}`);
    const [from, to] = value?.split('=') ?? [];
    if (!from || !to) throw new Error(`--copy expects from=to, got ${value}`);
    copies.push({ from, to });
  }
  return copies;
}

async function main() {
  const packageDir = process.cwd();
  const copies = parseCopies(process.argv.slice(2));
  const { name, entries } = bundleEntries(packageDir);
  const esbuild = await loadEsbuild(packageDir);

  fs.rmSync(path.join(packageDir, BUNDLE_OUT_DIR), { recursive: true, force: true });
  const result = await esbuild.build(bundleOptions(packageDir, entries));

  for (const { from, to } of copies) {
    fs.cpSync(path.join(packageDir, from), path.join(packageDir, to), { recursive: true });
  }

  const outputs = Object.keys(result.metafile.outputs).filter((file) => file.endsWith('.js'));
  const inputs = Object.keys(result.metafile.inputs).length;
  console.log(`${name}: bundled ${inputs} source files into ${outputs.length} files (${entries.length} entries)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

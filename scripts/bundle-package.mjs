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
 * - `minify: true` (whitespace + syntax + identifiers) and `legalComments: 'none'` minimize V8
 *   `Script.source` heap retention; external `.map` source maps preserve full stack-trace mapping.
 * - For official plugin packages (`zhin.type === 'plugin'`), relative imports from `plugin.ts` and
 *   convention directories (`commands/`, `adapters/`, etc.) into `src/` are automatically added as
 *   entry points so `build-plugin-runtime-entries.mjs` rewrites to `lib/` stay valid.
 * - `lib/` is removed first, so no stale per-file `tsc` output survives; declarations come from
 *   `tsc --emitDeclarationOnly` afterwards.
 * - `--copy from=to` copies non-code assets (e.g. Markdown prompts) into `lib/`.
 *
 * `scripts/check-bundle-integrity.mjs` verifies the result (same options via `bundleOptions()`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BUNDLE_OUT_DIR = 'lib';
export const BUNDLE_CHUNK_DIR = '_chunks';

const PLUGIN_CAPABILITY_DIRS = [
  'adapters',
  'agents',
  'tools',
  'hooks',
  'handlers',
  'commands',
  'components',
  'mcps',
  'middlewares',
  'pages',
  'prompt-sections',
  'schedules',
  'skills',
];

function collectTsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (/\.(?:ts|tsx|mts|cts)$/u.test(entry.name) && !/\.d\.(?:ts|mts)$/u.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Discovers `src/*` targets imported by `plugin.ts` or convention directories in a plugin package,
 * so `build-plugin-runtime-entries.mjs` rewrites (`../src/foo.js` -> `../lib/foo.js`) resolve cleanly.
 */
export function pluginConventionEntries(packageDir, manifest) {
  if (manifest.zhin?.type !== 'plugin') return [];
  const files = [];
  const pluginTs = path.join(packageDir, 'plugin.ts');
  if (fs.existsSync(pluginTs)) files.push(pluginTs);
  for (const dir of PLUGIN_CAPABILITY_DIRS) collectTsFiles(path.join(packageDir, dir), files);

  const srcRoot = path.join(packageDir, 'src');
  const seenOut = new Set();
  const entries = [];
  const importPattern = /(?:from\s*|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/gu;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const fileDir = path.dirname(file);
    for (const match of text.matchAll(importPattern)) {
      const spec = match[1];
      const resolved = path.resolve(fileDir, spec);
      const rel = path.relative(srcRoot, resolved).split(path.sep).join('/');
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const out = rel.replace(/\.(?:js|mjs|cjs|ts|tsx|mts|cts)$/u, '');
      if (seenOut.has(out)) continue;
      const source = ['ts', 'tsx', 'mts']
        .map((ext) => `src/${out}.${ext}`)
        .find((candidate) => fs.existsSync(path.join(packageDir, candidate)));
      if (!source) continue;
      seenOut.add(out);
      entries.push({ subpath: null, out, source, importTarget: `./${BUNDLE_OUT_DIR}/${out}.js` });
    }
  }
  return entries;
}

/** Maps each `exports` subpath with a `./lib/*.js` import target to its source file. */
export function bundleEntries(packageDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const exportsField = manifest.exports;
  if (!exportsField || typeof exportsField !== 'object') {
    throw new Error(`${manifest.name}: package.json has no exports map to bundle`);
  }
  const entries = [];
  const seenOut = new Set();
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
    seenOut.add(out);
    entries.push({ subpath, out, source, importTarget });
  }
  const extraTargets = [
    ...(typeof manifest.bin === 'string'
      ? [manifest.bin]
      : manifest.bin && typeof manifest.bin === 'object'
        ? Object.values(manifest.bin)
        : []),
    ...(typeof manifest.zhin?.entry === 'string' ? [manifest.zhin.entry] : []),
    // Named Feature providers (`zhin.providers.<name>.entry`) load as their own entry points too.
    ...(manifest.zhin?.providers && typeof manifest.zhin.providers === 'object'
      ? Object.values(manifest.zhin.providers).map((provider) => provider?.entry)
      : []),
  ];
  for (const target of extraTargets) {
    if (typeof target !== 'string') continue;
    const match = /^\.\/lib\/(.+)\.js$/u.exec(target);
    if (!match) continue;
    const out = match[1];
    if (seenOut.has(out)) continue;
    const source = ['ts', 'tsx', 'mts']
      .map((extension) => `src/${out}.${extension}`)
      .find((candidate) => fs.existsSync(path.join(packageDir, candidate)));
    if (!source) continue;
    seenOut.add(out);
    entries.push({ subpath: null, out, source, importTarget: target });
  }
  for (const extra of pluginConventionEntries(packageDir, manifest)) {
    if (!seenOut.has(extra.out)) {
      seenOut.add(extra.out);
      entries.push(extra);
    }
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
    minify: true,
    charset: 'ascii',
    legalComments: 'none',
    sourcemap: true,
    sourcesContent: false,
    chunkNames: `${BUNDLE_CHUNK_DIR}/[name]-[hash]`,
    tsconfig: 'tsconfig.json',
    metafile: true,
    logLevel: 'warning',
  };
}

/** Resolves esbuild from the package being built, falling back to the workspace's zhin package. */
export async function loadEsbuild(packageDir) {
  const candidates = [
    path.join(packageDir, 'package.json'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'im', 'zhin', 'package.json'),
  ];
  for (const manifest of candidates) {
    try {
      const require = createRequire(manifest);
      return await import(pathToFileURL(require.resolve('esbuild')).href);
    } catch {
      // Try next candidate.
    }
  }
  throw new Error(`esbuild not found from ${packageDir}`);
}

/** Parses extra `--entry src/<path>.ts` arguments (e.g. child-process worker scripts). */
export function parseExtraEntries(packageDir, sources) {
  return sources.map((source) => {
    const normalized = source.replace(/^\.\//u, '');
    const match = /^src\/(.+)\.(?:ts|tsx|mts)$/u.exec(normalized);
    if (!match) throw new Error(`--entry expects src/<path>.ts, got ${source}`);
    const out = match[1];
    if (!fs.existsSync(path.join(packageDir, normalized))) {
      throw new Error(`--entry source file not found: ${normalized}`);
    }
    return { subpath: null, out, source: normalized, importTarget: `./${BUNDLE_OUT_DIR}/${out}.js` };
  });
}

function parseArgs(argv) {
  const copies = [];
  const extraEntries = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--copy' || arg.startsWith('--copy=')) {
      const value = arg === '--copy' ? argv[++index] : arg.slice('--copy='.length);
      const [from, to] = value?.split('=') ?? [];
      if (!from || !to) throw new Error(`--copy expects from=to, got ${value}`);
      copies.push({ from, to });
      continue;
    }
    if (arg === '--entry' || arg.startsWith('--entry=')) {
      const value = arg === '--entry' ? argv[++index] : arg.slice('--entry='.length);
      if (!value) throw new Error(`--entry expects src/<path>.ts, got ${value}`);
      extraEntries.push(value);
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return { copies, extraEntries };
}

/**
 * The publish job builds every package once (`pnpm build`) before `changeset publish`, which then
 * runs each package's `prepack` / `prepublishOnly` build again, many packages at a time. Rebuilding
 * there removes `lib/` while dependents' `tsc --emitDeclarationOnly` reads its declarations (the
 * 2026-12-23 release lost eight game plugins that way while `@zhin.js/plugin-game-hub` re-bundled).
 * With `ZHIN_PUBLISH_PREBUILT=1` an existing bundle is kept as is.
 */
function keepPrebuiltBundle(packageDir, entries) {
  if (process.env.ZHIN_PUBLISH_PREBUILT !== '1') return false;
  const outDir = path.join(packageDir, BUNDLE_OUT_DIR);
  return entries.length > 0 && fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0;
}

async function main() {
  const packageDir = process.cwd();
  const { copies, extraEntries } = parseArgs(process.argv.slice(2));
  const { name, entries } = bundleEntries(packageDir);
  const allEntries = [...entries, ...parseExtraEntries(packageDir, extraEntries)];
  if (keepPrebuiltBundle(packageDir, allEntries)) {
    console.log(`${name}: kept the bundle from the earlier build (ZHIN_PUBLISH_PREBUILT=1)`);
    return;
  }
  const esbuild = await loadEsbuild(packageDir);

  fs.rmSync(path.join(packageDir, BUNDLE_OUT_DIR), { recursive: true, force: true });
  const result = await esbuild.build(bundleOptions(packageDir, allEntries));

  const srcLocalesDir = path.join(packageDir, 'src', 'locales');
  if (fs.existsSync(srcLocalesDir)) {
    fs.cpSync(srcLocalesDir, path.join(packageDir, BUNDLE_OUT_DIR, 'locales'), { recursive: true });
  }

  for (const { from, to } of copies) {
    fs.cpSync(path.join(packageDir, from), path.join(packageDir, to), { recursive: true });
  }

  const outputs = Object.keys(result.metafile.outputs).filter((file) => file.endsWith('.js'));
  const inputs = Object.keys(result.metafile.inputs).length;
  console.log(`${name}: bundled ${inputs} source files into ${outputs.length} files (${allEntries.length} entries)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

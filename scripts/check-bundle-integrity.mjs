#!/usr/bin/env node
/**
 * check:bundle-integrity — verifies packages whose `build` uses scripts/bundle-package.mjs
 * (ADR 0068 P1). Run after `pnpm build` (it reads each package's `lib/`).
 *
 * For every bundled package:
 * 1. every source file esbuild read lands in exactly one output file (a duplicated module would
 *    duplicate its module-level state: Tokens, singletons, caches);
 * 2. every source file with runtime code under `src/` is reachable from some `exports` entry (a
 *    file nothing imports would silently disappear from the published package), unless
 *    scripts/bundle-integrity-allowlist.json lists it with a reason;
 * 3. `lib/` holds exactly the files this build produces (no stale per-file `tsc` output), every
 *    `exports` subpath has both its `.js` and its `.d.ts`, and every `--copy` asset was copied;
 * 4. no output imports a path under `src/`;
 * 5. every `exports` subpath imports in a fresh Node process and exposes the same export names as
 *    a per-file `tsc` build of the same sources.
 *
 *   node scripts/check-bundle-integrity.mjs [--build | --skip-unbuilt] [--package packages/im/agent]
 *
 * --build  first build each bundled package and its workspace dependencies (turbo, cached), so
 *          `pnpm check:bundle-integrity` works on a fresh checkout.
 * --skip-unbuilt  skip packages without `lib/` (CI's build job checks only what it built).
 */
import { execFile, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BUNDLE_OUT_DIR, bundleEntries, bundleOptions, loadEsbuild, parseExtraEntries } from './bundle-package.mjs';

const run = promisify(execFile);
const ts = createRequire(import.meta.url)('typescript');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_DIRS = ['basic', 'packages', 'plugins'];
const REFERENCE_DIR = '.bundle-integrity';
const ALLOWLIST = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'bundle-integrity-allowlist.json'), 'utf8'));

function findBundledPackages() {
  const found = [];
  const visit = (dir, depth) => {
    if (depth > 4) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const child = path.join(dir, entry.name);
      const manifestPath = path.join(child, 'package.json');
      if (fs.existsSync(manifestPath)) {
        const build = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).scripts?.build ?? '';
        if (build.includes('bundle-package.mjs')) found.push(child);
        continue;
      }
      visit(child, depth + 1);
    }
  };
  for (const dir of WORKSPACE_DIRS) {
    const absolute = path.join(repoRoot, dir);
    if (fs.existsSync(absolute)) visit(absolute, 0);
  }
  return found;
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(absolute, base) : [path.relative(base, absolute).split(path.sep).join('/')];
  });
}

/** Source files that emit JavaScript (not declaration files, not type-only modules). */
function runtimeSourceFiles(packageDir, esbuild) {
  const files = listFiles(path.join(packageDir, 'src'))
    .filter((file) => /\.(ts|tsx|mts)$/u.test(file) && !/\.d\.(ts|mts)$/u.test(file) && !/\.test\.tsx?$/u.test(file));
  return files.filter((file) => {
    const absolute = path.join(packageDir, 'src', file);
    const { code } = esbuild.transformSync(fs.readFileSync(absolute, 'utf8'), {
      loader: file.endsWith('x') ? 'tsx' : 'ts',
      format: 'esm',
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: false } },
    });
    // Type-only modules compile to nothing but (optionally) `export {};`.
    return code.replace(/export\s*\{\s*\};?/gu, '').trim().length > 0;
  }).map((file) => `src/${file}`);
}

async function exportNames(packageDir, files) {
  const script = `
    const files = JSON.parse(process.argv[1]);
    const result = {};
    for (const file of files) {
      try {
        const namespace = await import(${JSON.stringify(pathToFileURL(packageDir).href + '/')} + file);
        result[file] = { names: Object.keys(namespace).sort() };
      } catch (error) {
        result[file] = { error: String(error?.stack ?? error).split('\\n').slice(0, 3).join(' | ') };
      }
    }
    process.stdout.write(JSON.stringify(result));
  `;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(files)], {
    cwd: packageDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  return JSON.parse(stdout);
}

/** Parsed dependency declarations (lib.*.d.ts, @types, built packages), shared by every package. */
const declarationFiles = new Map();

/**
 * `tsc -p tsconfig.json --noCheck --outDir <referenceDir>` in this process, so the declarations
 * every package needs are parsed once instead of once per package.
 */
function emitReference(packageDir, referenceDir) {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.join(packageDir, 'tsconfig.json'),
    { outDir: referenceDir, declaration: false, declarationMap: false, noCheck: true },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: failOnDiagnostics },
  );
  failOnDiagnostics(...parsed.errors);
  const host = ts.createCompilerHost(parsed.options);
  const read = host.getSourceFile.bind(host);
  host.getCurrentDirectory = () => packageDir;
  host.getSourceFile = (file, options, ...rest) => {
    if (!file.endsWith('.d.ts')) return read(file, options, ...rest);
    const key = [file, options.languageVersion, options.impliedNodeFormat, options.jsDocParsingMode].join('|');
    if (!declarationFiles.has(key)) declarationFiles.set(key, read(file, options, ...rest));
    return declarationFiles.get(key);
  };
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, host });
  const { emitSkipped, diagnostics } = program.emit();
  failOnDiagnostics(...program.getOptionsDiagnostics(), ...program.getSyntacticDiagnostics(), ...diagnostics);
  if (emitSkipped) throw new Error(`${packageDir}: TypeScript emitted no reference build`);
}

function failOnDiagnostics(...diagnostics) {
  const errors = diagnostics.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length === 0) return;
  throw new Error(ts.formatDiagnostics(errors, {
    getCanonicalFileName: (file) => file, getCurrentDirectory: () => repoRoot, getNewLine: () => '\n',
  }));
}

async function checkPackage(packageDir) {
  const problems = [];
  const { name, entries } = bundleEntries(packageDir);
  const esbuild = await loadEsbuild(packageDir);
  const libDir = path.join(packageDir, BUNDLE_OUT_DIR);
  if (!fs.existsSync(libDir)) return [`${name}: ${BUNDLE_OUT_DIR}/ is missing — run its build first`];

  const build = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).scripts?.build ?? '';
  const extraEntrySources = [...build.matchAll(/--entry[ =](\S+)/gu)].map((match) => match[1]);
  const allEntries = [...entries, ...parseExtraEntries(packageDir, extraEntrySources)];

  // Same options as the real build, without writing: the expected file set and the input→output map.
  const result = await esbuild.build({ ...bundleOptions(packageDir, allEntries), write: false, logLevel: 'silent' });
  const owners = new Map();
  for (const [output, meta] of Object.entries(result.metafile.outputs)) {
    for (const input of Object.keys(meta.inputs)) {
      if (!input.startsWith('src/')) continue;
      owners.set(input, [...(owners.get(input) ?? []), output]);
    }
  }
  // 1. exactly one output per bundled source file
  for (const [input, outputs] of owners) {
    if (outputs.length > 1) problems.push(`${input} is bundled into ${outputs.length} files: ${outputs.join(', ')}`);
  }
  // 2. every runtime source file is reachable (or allowlisted with a reason)
  const allowed = ALLOWLIST[name] ?? {};
  for (const file of runtimeSourceFiles(packageDir, esbuild)) {
    if (owners.has(file)) {
      if (file in allowed) problems.push(`${file} is allowlisted as unreachable but is bundled now — remove it from scripts/bundle-integrity-allowlist.json`);
    } else if (!(file in allowed)) {
      problems.push(`${file} has runtime code but no exports entry reaches it (add an exports entry, or allowlist it with a reason)`);
    }
  }
  // 3. lib/ matches this build; every entry has .js and .d.ts
  const expected = new Set(Object.keys(result.metafile.outputs).map((file) => path.relative(BUNDLE_OUT_DIR, file).split(path.sep).join('/')));
  const actual = listFiles(libDir);
  for (const file of actual) {
    if (/\.(js|mjs|cjs)(\.map)?$/u.test(file) && !expected.has(file)) problems.push(`${BUNDLE_OUT_DIR}/${file} is not produced by the bundle (stale output?)`);
  }
  for (const file of expected) {
    if (!actual.includes(file)) problems.push(`${BUNDLE_OUT_DIR}/${file} is missing (rebuild the package)`);
  }
  for (const [, from, to] of build.matchAll(/--copy[ =](\S+?)=(\S+)/gu)) {
    const source = listFiles(path.join(packageDir, from));
    const copied = new Set(listFiles(path.join(packageDir, to)));
    for (const file of source) if (!copied.has(file)) problems.push(`${to}/${file} is missing (--copy ${from}=${to})`);
  }
  for (const entry of entries) {
    if (!actual.includes(`${entry.out}.d.ts`)) problems.push(`exports["${entry.subpath ?? entry.out}"] has no ${BUNDLE_OUT_DIR}/${entry.out}.d.ts`);
  }
  // 4. no output points back into src/
  for (const file of actual.filter((candidate) => candidate.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(libDir, file), 'utf8');
    const match = /(?:from\s*|import\s*\(\s*|import\s+)["'](\.{1,2}\/(?:[^"']*\/)?src\/[^"']*)["']/u.exec(code);
    if (match) problems.push(`${BUNDLE_OUT_DIR}/${file} imports ${match[1]}`);
  }
  // 5. same export names as a per-file tsc build
  const referenceDir = path.join(packageDir, REFERENCE_DIR);
  fs.rmSync(referenceDir, { recursive: true, force: true });
  try {
    emitReference(packageDir, referenceDir);
    const exportEntries = entries.filter((entry) => entry.subpath !== null);
    const [bundled, reference] = await Promise.all([BUNDLE_OUT_DIR, REFERENCE_DIR].map((dir) => (
      exportNames(packageDir, exportEntries.map((entry) => `${dir}/${entry.out}.js`))
    )));
    for (const entry of exportEntries) {
      const got = bundled[`${BUNDLE_OUT_DIR}/${entry.out}.js`];
      const want = reference[`${REFERENCE_DIR}/${entry.out}.js`];
      if (got?.error) { problems.push(`exports["${entry.subpath}"] fails to import: ${got.error}`); continue; }
      if (want?.error) { problems.push(`exports["${entry.subpath}"] tsc reference fails to import: ${want.error}`); continue; }
      const missing = want.names.filter((exportName) => !got.names.includes(exportName));
      const extra = got.names.filter((exportName) => !want.names.includes(exportName));
      if (missing.length || extra.length) {
        problems.push(`exports["${entry.subpath}"] export names differ from tsc — missing: [${missing.join(', ')}] extra: [${extra.join(', ')}]`);
      }
    }
  } finally {
    fs.rmSync(referenceDir, { recursive: true, force: true });
  }
  return problems.map((problem) => `${name}: ${problem}`);
}

async function main() {
  const args = process.argv.slice(2);
  const build = args.includes('--build');
  const packageIndex = args.indexOf('--package');
  const only = packageIndex >= 0 ? path.resolve(repoRoot, args[packageIndex + 1] ?? '') : null;
  const skipUnbuilt = args.includes('--skip-unbuilt');
  const packages = (only ? [only] : findBundledPackages())
    .filter((dir) => !skipUnbuilt || fs.existsSync(path.join(dir, BUNDLE_OUT_DIR)));
  if (packages.length === 0) {
    console.log('check:bundle-integrity: no bundled packages');
    return;
  }
  if (build) {
    const filters = packages.map((dir) => `--filter=${JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name}...`);
    execFileSync('pnpm', ['exec', 'turbo', 'run', 'build', ...filters, '--output-logs=errors-only'], {
      cwd: repoRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  }
  // Compiling is serial in this process; the import probes run in child processes alongside it.
  const results = new Array(packages.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), packages.length) }, async () => {
    while (next < packages.length) {
      const index = next++;
      results[index] = await checkPackage(packages[index]);
    }
  }));
  const problems = results.flat();
  if (problems.length > 0) {
    console.error(`check:bundle-integrity: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`check:bundle-integrity: ${packages.map((dir) => path.relative(repoRoot, dir)).join(', ')} OK`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});

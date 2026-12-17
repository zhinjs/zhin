/**
 * Production AOT precompiler (`zhin build --aot`): compiles project `.ts`/`.tsx`/`.mts`/`.cts`
 * sources into `.zhin/dist/*.js` using esbuild at build time (and mirrors sibling `.js`/`.mjs`/`.cjs`/`.json`
 * runtime assets) so `zhin start --no-watch` runs pure JavaScript without initializing Node's
 * SWC TypeScript stripper (~25 MB) or `tsx` + `esbuild --service` (~40 MB).
 */
import { copyFile, lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

const ALWAYS_IGNORED_DIRS = new Set(['.git', '.zhin', 'node_modules']);
const ROOT_ONLY_IGNORED_DIRS = new Set(['dist', 'lib', 'client', 'coverage', 'data', 'logs', 'tests', '__tests__']);

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);
const COPY_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json']);

export interface AotBuildResult {
  readonly outDir: string;
  readonly filesCompiled: number;
  readonly durationMs: number;
}

async function collectProjectFiles(
  root: string,
  dir: string,
  tsOut: string[],
  copyOut: string[],
  nodeModulesOut: string[],
  allowedRootDirs: ReadonlySet<string>,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
    throw error;
  }
  const isRoot = dir === root;
  for (const entry of entries) {
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      if (entry.name === 'node_modules') {
        if (!isRoot) {
          nodeModulesOut.push(join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (ALWAYS_IGNORED_DIRS.has(entry.name)) continue;
      if (isRoot && ROOT_ONLY_IGNORED_DIRS.has(entry.name) && !allowedRootDirs.has(entry.name)) continue;
      await collectProjectFiles(root, join(dir, entry.name), tsOut, copyOut, nodeModulesOut, allowedRootDirs);
    } else if (entry.isFile()) {
      const ext = extname(entry.name);
      if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts') || entry.name.endsWith('.spec.ts')) continue;
      if (TS_EXTENSIONS.has(ext)) {
        tsOut.push(join(dir, entry.name));
      } else if (COPY_EXTENSIONS.has(ext)) {
        if (isRoot && (entry.name === 'package.json' || entry.name === 'tsconfig.json' || entry.name.endsWith('.lock'))) continue;
        copyOut.push(join(dir, entry.name));
      }
    }
  }
}

function rewriteTsImportTarget(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.endsWith('.tsx')) return `${value.slice(0, -4)}.js`;
    if (value.endsWith('.ts')) return `${value.slice(0, -3)}.js`;
    if (value.endsWith('.mts')) return `${value.slice(0, -4)}.mjs`;
    if (value.endsWith('.cts')) return `${value.slice(0, -4)}.cjs`;
    return value;
  }
  if (Array.isArray(value)) return value.map(rewriteTsImportTarget);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rewriteTsImportTarget(v);
    }
    return out;
  }
  return value;
}

function collectImportRootDirs(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const match = /^\.\/([^/]+)/.exec(value);
    if (match?.[1]) out.add(match[1]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectImportRootDirs(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) collectImportRootDirs(nested, out);
  }
}

async function buildOutPackageJson(root: string): Promise<{ readonly json: string; readonly allowedRootDirs: ReadonlySet<string> }> {
  const pkg: Record<string, unknown> = { type: 'module' };
  const allowedRootDirs = new Set<string>();
  try {
    const raw = await readFile(join(root, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.imports && typeof parsed.imports === 'object') {
      collectImportRootDirs(parsed.imports, allowedRootDirs);
      pkg.imports = rewriteTsImportTarget(parsed.imports);
    }
  } catch {
    // Missing or unreadable root package.json: minimal ESM marker is sufficient.
  }
  return { json: `${JSON.stringify(pkg, null, 2)}\n`, allowedRootDirs };
}

async function linkWorkspaceNodeModules(sourceNodeModules: string, targetLink: string): Promise<void> {
  await mkdir(dirname(targetLink), { recursive: true });
  try {
    const stat = await lstat(targetLink);
    if (stat.isSymbolicLink()) {
      const existing = await readlink(targetLink);
      if (resolve(dirname(targetLink), existing) === sourceNodeModules) return;
    }
    await rm(targetLink, { recursive: true, force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  await symlink(sourceNodeModules, targetLink, process.platform === 'win32' ? 'junction' : 'dir');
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
  const { json: outPkgJson, allowedRootDirs } = await buildOutPackageJson(root);
  const sources: string[] = [];
  const runtimeAssets: string[] = [];
  const workspaceNodeModules: string[] = [];
  await collectProjectFiles(root, root, sources, runtimeAssets, workspaceNodeModules, allowedRootDirs);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'package.json'), outPkgJson, 'utf8');

  if (sources.length > 0) {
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
        minify: true,
        charset: 'ascii',
        legalComments: 'none',
        sourcemap: 'external',
        sourcesContent: false,
        sourcefile: relative(dirname(targetPath), sourcePath),
      });
      await mkdir(dirname(targetPath), { recursive: true });
      const mapSuffix = transformed.map ? `//# sourceMappingURL=${basename(targetPath)}.map\n` : '';
      await writeFile(targetPath, `${transformed.code}${mapSuffix}`, 'utf8');
      if (transformed.map) {
        await writeFile(`${targetPath}.map`, transformed.map, 'utf8');
      }
    }));
  }

  if (runtimeAssets.length > 0) {
    await Promise.all(runtimeAssets.map(async (assetPath) => {
      const rel = relative(root, assetPath);
      const targetPath = join(outDir, rel);
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(assetPath, targetPath);
    }));
  }

  if (workspaceNodeModules.length > 0) {
    await Promise.all(workspaceNodeModules.map(async (sourceNodeModules) => {
      const rel = relative(root, sourceNodeModules);
      const targetLink = join(outDir, rel);
      await linkWorkspaceNodeModules(sourceNodeModules, targetLink);
    }));
  }

  return {
    outDir,
    filesCompiled: sources.length,
    durationMs: Date.now() - startedAt,
  };
}

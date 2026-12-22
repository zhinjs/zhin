#!/usr/bin/env node
/**
 * Typecheck and build the official Console against packed workspace artifacts.
 *
 * This deliberately crosses the publish seam: the Console never sees workspace
 * source or a manually replaced node_modules directory.
 */
import { execFileSync } from 'node:child_process';
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveWorkspacePackClosure,
  withWorkspaceTarballOverrides,
  workspaceDependencyNames,
} from './workspace-pack-closure.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const consoleSource = process.env.ZHIN_CONSOLE_DIR
  ? path.resolve(process.env.ZHIN_CONSOLE_DIR)
  : null;

if (!consoleSource) {
  console.error('ZHIN_CONSOLE_DIR must point to a checkout of github.com/zhinjs/console');
  process.exit(2);
}

const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'zhin-console-contract-'));
const packDir = path.join(tempRoot, 'packs');
const consoleDir = path.join(tempRoot, 'console');

function pnpm(args, cwd) {
  execFileSync('pnpm', args, { cwd, stdio: 'inherit', env: process.env });
}

function readPackedManifest(tarball) {
  return JSON.parse(execFileSync(
    'tar',
    ['-xOf', tarball, 'package/package.json'],
    { encoding: 'utf8' },
  ));
}

async function listWorkspacePackages() {
  const listed = JSON.parse(execFileSync(
    'pnpm',
    ['list', '--recursive', '--depth', '-1', '--json'],
    { cwd: repoRoot, encoding: 'utf8', env: process.env },
  ));
  const packages = [];
  for (const entry of listed) {
    if (!entry.name || !entry.path) continue;
    const manifest = JSON.parse(await readFile(path.join(entry.path, 'package.json'), 'utf8'));
    packages.push({ name: entry.name, dir: entry.path, manifest });
  }
  return packages;
}

async function readPackedPackages() {
  const result = new Map();
  for (const name of await readdir(packDir)) {
    if (!name.endsWith('.tgz')) continue;
    const tarball = path.join(packDir, name);
    const manifest = readPackedManifest(tarball);
    result.set(manifest.name, { tarball, manifest });
  }
  return result;
}

async function copyConsole(target) {
  await cp(consoleSource, target, {
    recursive: true,
    filter(source) {
      const relative = path.relative(consoleSource, source);
      if (!relative) return true;
      const first = relative.split(path.sep)[0];
      return !['.git', '.claude', '.codegraph', 'node_modules', 'dist'].includes(first);
    },
  });
}

/** The bundler ignores imports that a package no longer exports, so types are checked first. */
function verifyConsole(dir) {
  pnpm(['typecheck'], dir);
  pnpm(['build'], dir);
}

/** Whether the Console fails with its own locked dependencies, without this candidate. */
async function consoleAlreadyBroken() {
  const baselineDir = path.join(tempRoot, 'console-baseline');
  await copyConsole(baselineDir);
  // Only a failed typecheck or build counts: an install that fails says nothing about the Console.
  pnpm(['install', '--frozen-lockfile'], baselineDir);
  try {
    verifyConsole(baselineDir);
    return false;
  } catch (error) {
    // Killed (out of memory, timeout) is not a verdict on the Console.
    if (error.signal || error.status == null) throw error;
    return true;
  }
}

try {
  await mkdir(packDir, { recursive: true });
  const workspacePackages = await listWorkspacePackages();
  const workspaceByName = new Map(workspacePackages.map((entry) => [entry.name, entry]));
  const packClosure = resolveWorkspacePackClosure(workspacePackages, [
    '@zhin.js/console',
    '@zhin.js/client',
  ]);
  const buildArgs = packClosure.flatMap(({ name }) => ['--filter', name]);
  pnpm([...buildArgs, 'build'], repoRoot);
  for (const entry of packClosure) {
    pnpm(['pack', '--pack-destination', packDir], entry.dir);
  }

  await copyConsole(consoleDir);

  const packedPackages = await readPackedPackages();
  const protocolPack = packedPackages.get('@zhin.js/console');
  const clientPack = packedPackages.get('@zhin.js/client');
  if (!protocolPack || !clientPack) {
    throw new Error('Packed Console protocol/client artifacts are missing');
  }
  const protocolManifest = protocolPack.manifest;
  const clientManifest = clientPack.manifest;
  if (clientManifest.dependencies?.['@zhin.js/console'] !== protocolManifest.version) {
    throw new Error(
      'Packed @zhin.js/client must depend on the packed @zhin.js/console version',
    );
  }
  for (const entry of packClosure) {
    const packed = packedPackages.get(entry.name);
    if (!packed) throw new Error(`Packed workspace artifact is missing: ${entry.name}`);
    for (const dependencyName of workspaceDependencyNames(entry.manifest, workspaceByName)) {
      const expectedVersion = workspaceByName.get(dependencyName).manifest.version;
      const actualVersion = packed.manifest.dependencies?.[dependencyName]
        ?? packed.manifest.optionalDependencies?.[dependencyName]
        ?? packed.manifest.peerDependencies?.[dependencyName];
      if (actualVersion !== expectedVersion) {
        throw new Error(
          `Packed ${entry.name} requires ${dependencyName}@${String(actualVersion)}; `
          + `expected local ${expectedVersion}`,
        );
      }
    }
  }
  pnpm(['install', '--frozen-lockfile'], consoleDir);
  const consoleManifestPath = path.join(consoleDir, 'package.json');
  const consoleManifest = JSON.parse(await readFile(consoleManifestPath, 'utf8'));
  const installManifest = withWorkspaceTarballOverrides(
    consoleManifest,
    packClosure,
    packedPackages,
  );
  await writeFile(
    consoleManifestPath,
    `${JSON.stringify(installManifest, null, 2)}\n`,
  );
  pnpm([
    'add', '--save-prod', '--save-exact',
    ...packClosure.map(({ name }) => `file:${packedPackages.get(name).tarball}`),
  ], consoleDir);
  let verifyError;
  try {
    verifyConsole(consoleDir);
  } catch (error) {
    verifyError = error;
  }
  if (!verifyError) {
    console.log('Console publish-contract check passed.');
  } else {
    // The Console is another repository: PR CI does not blame a candidate for a Console main that
    // is broken on its own. Releases never set this, so they still require a working Console.
    const tolerated = process.env.ZHIN_CONSOLE_TOLERATE_BROKEN_BASELINE === '1' && await consoleAlreadyBroken();
    if (!tolerated) throw verifyError;
    console.log('::warning::zhinjs/console main does not typecheck and build with its own locked dependencies either; '
      + 'its contract with this change was not verified. Fix zhinjs/console before the next release.');
  }
} finally {
  if (process.env.KEEP_CONSOLE_CONTRACT_TEMP === '1') {
    console.log(`Preserved contract workspace: ${tempRoot}`);
  } else {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

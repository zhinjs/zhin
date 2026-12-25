#!/usr/bin/env node
/**
 * Publishes a release in dependency order, so `npm create zhin-app` keeps working while it runs.
 *
 * `changeset publish` uploads every package at once, and npm makes an uploaded version visible
 * only some minutes later, in no particular order. In the 2026-12-25 release create-zhin-app@1.3.26
 * was `latest` at 07:53:17Z while the @zhin.js/kernel@1.8.6 it pins appeared at 07:54:09Z and
 * zhin.js@1.11.27 at 07:55:47Z: for minutes every new project failed with ETARGET or a 404 tarball.
 *
 * Here a package is uploaded only after npm serves everything it depends on: one `changeset
 * publish` per wave (limited to that wave by ZHIN_PUBLISH_ONLY, see patch-changesets-for-pnpm11.mjs),
 * then a wait until the versions and tarballs of the wave can be downloaded.
 * The order is explained in docs/contributing/publishing.md.
 *
 * A failed or timed-out wave stops the release. What is already on npm only depends on versions
 * that are on npm too, so it stays installable, and "Re-run failed jobs" publishes the rest. Once
 * create-zhin-app is out that is urgent: new projects wait for the missing packages.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWorkspaceGraph } from '../lib/workspace-graph.mjs';
import { registryUrl } from '../registry-version-collisions.mjs';
import { runPublishWithRetry } from './publish-with-retry.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * `npm create zhin-app` needs zhin.js, the gateway, the CLI, the agent and the adapters from one
 * release: a new zhin.js with an older gateway installs but does not start. npm cannot switch them all at once, so
 * create-zhin-app goes out before them, and it waits for the rest of its own release before it
 * installs a project (waitForScaffoldRelease in packages/toolkit/create-zhin/src/install.ts).
 */
const SCAFFOLD = 'create-zhin-app';
const isReleasedAfterScaffold = (name) => name === 'zhin.js' || name === '@zhin.js/agent' || name.startsWith('@zhin.js/adapter-');
/** What a default project needs; published right after the scaffold to keep that wait short. */
const DEFAULT_PROJECT = ['zhin.js', '@zhin.js/gateway', '@zhin.js/cli', '@zhin.js/agent', '@zhin.js/adapter-sandbox'];
/** The registry CDN and npm's own cache may answer with the previous create-zhin-app this long (max-age=300). */
const METADATA_CACHE_MS = 5 * 60_000;

/** Public workspace packages: `{ name, version, dependencies, requiredPeers }` (workspace names only). */
export function readPublicPackages() {
  const manifests = [...readWorkspaceGraph().values()]
    .map(({ dir }) => JSON.parse(readFileSync(path.join(repoRoot, dir, 'package.json'), 'utf8')))
    .filter((manifest) => manifest.private !== true);
  const names = new Set(manifests.map((manifest) => manifest.name));
  return manifests.map((manifest) => ({
    name: manifest.name,
    version: manifest.version,
    dependencies: Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })
      .filter((name) => names.has(name)),
    requiredPeers: Object.keys(manifest.peerDependencies ?? {})
      .filter((name) => names.has(name) && manifest.peerDependenciesMeta?.[name]?.optional !== true),
  }));
}

/** `names` and everything that (transitively) needs one of them. */
function withDependents(names, packages) {
  const found = new Set(names);
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const { name, dependencies, requiredPeers } of packages) {
      if ([...dependencies, ...requiredPeers].some((needed) => found.has(needed))) found.add(name);
    }
  }
  return found;
}

/**
 * Groups `pending` package names into waves: everything a package needs is in an earlier wave (or
 * not pending). A cycle through a required peer is broken at the peer; a cycle of plain
 * dependencies has no valid order and throws.
 */
export function planPublishWaves(packages, pending) {
  const byName = new Map(packages.map((node) => [node.name, node]));
  const remaining = new Set(pending);
  const afterScaffold = withDependents([SCAFFOLD, ...packages.map(({ name }) => name).filter(isReleasedAfterScaffold)], packages);
  afterScaffold.delete(SCAFFOLD);
  const beforeScaffold = packages.map(({ name }) => name).filter((name) => name !== SCAFFOLD && !afterScaffold.has(name));
  const isReady = (names) => names.every((name) => !remaining.has(name));
  const releaseOrder = (name) => {
    if (name === SCAFFOLD) return beforeScaffold;
    if (!afterScaffold.has(name)) return [];
    return DEFAULT_PROJECT.includes(name) ? [SCAFFOLD] : [SCAFFOLD, ...DEFAULT_PROJECT];
  };
  const waves = [];
  while (remaining.size > 0) {
    const installable = [...remaining].filter((name) => isReady([...byName.get(name).dependencies, ...releaseOrder(name)]));
    const withPeers = installable.filter((name) => isReady(byName.get(name).requiredPeers));
    const wave = withPeers.length > 0 ? withPeers : installable;
    if (wave.length === 0) throw new Error(`Dependency cycle between: ${[...remaining].join(', ')}`);
    for (const name of wave) remaining.delete(name);
    waves.push(wave);
  }
  return waves;
}

/**
 * Whether npm serves this version and its tarball. The CDN keeps package metadata for 5 minutes and
 * also remembers a 404 tarball, so each probe carries its own query string: it reads the current
 * state and never leaves a stale answer behind for people installing the package.
 */
export async function isDownloadable({ name, version }, fetchImpl = fetch) {
  const fresh = (url) => `${url}?probe=${Date.now()}`;
  const request = (url, options) => fetchImpl(fresh(url), { ...options, signal: AbortSignal.timeout(30_000) });
  const metadata = await request(registryUrl(name), { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
  if (metadata.status === 404) return false;
  if (!metadata.ok) throw new Error(`npm registry ${name}: HTTP ${metadata.status}`);
  const tarball = (await metadata.json()).versions?.[version]?.dist?.tarball;
  if (!tarball) return false;
  return (await request(tarball, { method: 'HEAD' })).ok;
}

/** Packages npm does not serve yet; one that cannot be checked counts as missing. */
async function findMissing(packages, check) {
  const served = await Promise.all(packages.map((node) => check(node).catch(() => false)));
  return packages.filter((_, index) => !served[index]);
}

export async function publishInDependencyOrder({
  packages = readPublicPackages(),
  check = isDownloadable,
  publishWave = (names) => runPublishWithRetry({ only: names }),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  pollMs = 10_000,
  waveTimeoutMs = 20 * 60_000,
  log = (message) => process.stderr.write(`[publish-order] ${message}\n`),
} = {}) {
  const byName = new Map(packages.map((node) => [node.name, node]));
  const waves = planPublishWaves(packages, (await findMissing(packages, check)).map((node) => node.name));
  if (waves.length === 0) log('Every package version is already on npm.');
  for (const [index, wave] of waves.entries()) {
    const label = `wave ${index + 1}/${waves.length}`;
    log(`${label}: ${wave.join(', ')}`);
    const code = await publishWave(wave);
    if (code !== 0) return code;
    if (index === waves.length - 1) break;

    const startedAt = now();
    let missing = wave.map((name) => byName.get(name));
    while ((missing = await findMissing(missing, check)).length > 0) {
      if (now() - startedAt >= waveTimeoutMs) {
        log(`${label}: npm still does not serve ${missing.map(({ name, version }) => `${name}@${version}`).join(', ')}. `
          + 'Later waves were not published; use "Re-run failed jobs" on this run once these versions are on npm.');
        return 1;
      }
      await sleep(pollMs);
    }
    log(`${label}: downloadable after ${Math.round((now() - startedAt) / 1000)}s`);
    if (wave.includes(SCAFFOLD)) {
      log(`${label}: waiting until no cache serves the previous ${SCAFFOLD}`);
      await sleep(METADATA_CACHE_MS);
    }
  }
  return 0;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) process.exit(await publishInDependencyOrder());

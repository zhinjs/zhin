/**
 * Drops turbo cache entries the current tree cannot use, right before the cache is saved.
 *
 * Every job restores the newest previous cache and adds its own entries, so without this the
 * saved archive only grows (620 MB in December 2026, against roughly 10 MB for one full build) and pushes
 * other caches, such as the pnpm store, out of the repository's 10 GB quota.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Cache files are named `<hash>.tar.zst`, `<hash>-meta.json`, ...; unknown names are left alone. */
export function staleEntries(files, hashes) {
  return files.filter(file => {
    const hash = /^([0-9a-f]{16})(?=[.-])/.exec(file)?.[1];
    return hash !== undefined && !hashes.has(hash);
  });
}

/** Task hashes of the root `build` script for the checked-out tree. */
export function currentHashes(root) {
  const [command, ...args] = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.build.split(' ');
  if (command !== 'turbo') throw new Error('The root build script no longer calls turbo directly');
  const output = execFileSync('pnpm', ['exec', 'turbo', ...args, '--dry=json'], {
    cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'],
  });
  // pnpm can print .npmrc warnings on stdout before turbo's JSON.
  const plan = JSON.parse(output.slice(output.search(/^\{/m)));
  return new Set(plan.tasks.map(task => task.hash));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve('.turbo/cache');
  if (existsSync(directory)) {
    const hashes = currentHashes(process.cwd());
    // An empty plan means the lookup went wrong, not that nothing is worth keeping.
    if (hashes.size === 0) throw new Error('turbo planned no build tasks');
    const files = readdirSync(directory);
    const stale = staleEntries(files, hashes);
    for (const file of stale) rmSync(join(directory, file), { recursive: true, force: true });
    console.log(`turbo cache: kept ${files.length - stale.length} files, removed ${stale.length}`);
  }
}

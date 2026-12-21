#!/usr/bin/env node
/**
 * `changeset publish` reads `json.error.summary` from the publish tool's `--json`
 * error. The npm CLI fills it, but pnpm 11 publishes natively and only sends
 * `{ error: { code, message } }`. For an `E403` changesets then calls
 * `isAlreadyPublishedError(undefined)`, which throws a TypeError and aborts the
 * whole `changeset publish`: a version npm already has (stale `npm info`, or a
 * 5xx retry that npm had in fact committed) is no longer skipped, and packages
 * published earlier in the same run never print `New tag:`, so their tags and
 * GitHub Releases are lost.
 *
 * The publish workflow runs this right after switching to pnpm 11 so changesets
 * falls back to `message` when `summary` is missing. It edits only the installed
 * copy in the CI runner's node_modules and fails loudly when the code it expects
 * is gone (e.g. after a changesets upgrade), so the fix can't silently lapse.
 */
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUMMARY = 'json.error.summary';
const PATCHED = '(json.error.summary ?? json.error.message ?? "")';

/** Returns the patched source, or `null` when the source is already patched. */
export function patchChangesetsSource(source, file = 'changesets source') {
  if (source.includes(PATCHED)) return null;
  const count = source.split(SUMMARY).length - 1;
  if (count === 0) {
    throw new Error(`${file}: no \`${SUMMARY}\` found; check whether changesets still needs this patch for pnpm 11`);
  }
  return source.split(SUMMARY).join(PATCHED);
}

export function patchInstalledChangesets(rootDir) {
  const require = createRequire(join(rootDir, 'package.json'));
  const distDir = join(dirname(require.resolve('@changesets/cli/package.json')), 'dist');
  const patched = [];
  for (const name of ['changesets-cli.cjs.js', 'changesets-cli.esm.js']) {
    const file = join(distDir, name);
    const next = patchChangesetsSource(readFileSync(file, 'utf8'), file);
    if (next !== null) {
      // pnpm hard-links node_modules files to its store; unlink first so the
      // edit doesn't leak into the store (and the cached store) as well.
      unlinkSync(file);
      writeFileSync(file, next);
      patched.push(file);
    }
  }
  return patched;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const patched = patchInstalledChangesets(rootDir);
  console.log(patched.length > 0
    ? `patched changesets for pnpm 11 publish errors:\n${patched.join('\n')}`
    : 'changesets already patched for pnpm 11 publish errors');
}

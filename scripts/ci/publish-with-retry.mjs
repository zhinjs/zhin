#!/usr/bin/env node
/**
 * Retries `pnpm pub` (`changeset publish`) on transient npm / Sigstore Rekor
 * transparency-log errors (e.g. `TLOG_CREATE_ENTRY_ERROR` HTTP 500).
 *
 * `changeset publish` is idempotent: packages that already succeeded on an
 * earlier attempt are skipped, and every attempt's stdout is forwarded verbatim
 * so `changesets/action` still captures all `New tag:` lines across retries.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// pnpm 11 publishes natively (no npm CLI): its `--json` error carries `code` and
// `message` but no `summary`, so `changeset publish` prints
// `an error occurred while publishing <pkg>: E500 <message>` (with
// scripts/ci/patch-changesets-for-pnpm11.mjs; `E500 undefined` without it).
// Match that form alongside the npm CLI's `npm error code E500`.
const TRANSIENT_PATTERNS = [
  /TLOG_CREATE_ENTRY_ERROR/i,
  /unexpected result from transparency log/i,
  /\bnpm error code E(?:429|500|502|503|504|TIMEDOUT|CONNRESET|AI_AGAIN|NOTFOUND)\b/i,
  /an error occurred while publishing \S+: E(?:429|500|502|503|504|TIMEDOUT|CONNRESET|AI_AGAIN|NOTFOUND)\b/i,
  /\b(?:429 Too Many Requests|500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout)\b/i,
  /\b(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket hang up)\b/i,
  // pnpm 11 fetches with undici: socket / connect failures surface as UND_ERR_* codes.
  /an error occurred while publishing \S+: (?:UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CLOSED)|ECONNREFUSED)\b/i,
  // Every package was already built by the publish job's `build packages` step, so a
  // prepack / prepublishOnly rebuild that fails here raced a dependency's parallel rebuild
  // (its `tsc` rewriting declarations another package was reading). A retry skips the
  // packages already on npm, so the dependency is no longer rebuilt.
  /an error occurred while publishing \S+: ELIFECYCLE \S+ (?:prepack|prepublishOnly):/i,
];

const FATAL_PATTERNS = [
  /\bnpm error code E(?:400|401|403|404|409|422)\b/i,
  /an error occurred while publishing \S+: E(?:400|401|403|404|409|422)\b/i,
  /cannot publish over the previously published versions/i,
];

// Strip ANSI escape codes before classifying error blocks.
function stripAnsi(text) {
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

/**
 * Splits `changeset publish` output into per-package error blocks when present.
 * Returns `true` only when no fatal auth/conflict error is present and every
 * failing package error block (or the whole output when unstructured) matches
 * a known transient pattern.
 */
export function isRetryablePublishError(rawOutput) {
  const output = stripAnsi(rawOutput);
  if (FATAL_PATTERNS.some((pattern) => pattern.test(output))) {
    return false;
  }

  const blockMarker = /an error occurred while publishing [^\n]+/gi;
  const matches = [...output.matchAll(blockMarker)];
  if (matches.length > 0) {
    const blocks = matches.map((match, idx) => {
      const start = match.index ?? 0;
      const end = idx + 1 < matches.length ? (matches[idx + 1].index ?? output.length) : output.length;
      return output.slice(start, end);
    });
    return blocks.every((block) => TRANSIENT_PATTERNS.some((pattern) => pattern.test(block)));
  }

  return TRANSIENT_PATTERNS.some((pattern) => pattern.test(output));
}

/**
 * Extracts `name@version` entries from the `packages failed to publish:` summary
 * emitted by `changeset publish`.
 */
export function extractFailedPackages(rawOutput) {
  const output = stripAnsi(rawOutput);
  const failed = new Set();
  const sectionIdx = output.lastIndexOf('packages failed to publish:');
  if (sectionIdx === -1) return failed;
  const tail = output.slice(sectionIdx);
  for (const line of tail.split(/\r?\n/)) {
    const match = line.match(/(@?[a-z0-9._-]+(?:\/[a-z0-9._-]+)?@\d+\.\d+\.\d+[^\s]*)/i);
    if (match) failed.add(match[1]);
  }
  return failed;
}

/**
 * Extracts `name@version` entries skipped on a retry because npm already has
 * that exact version (e.g. npm committed the tarball before returning a 5xx).
 */
export function extractAlreadyPublishedPackages(rawOutput) {
  const output = stripAnsi(rawOutput);
  const skipped = new Set();
  const re = /(@?[a-z0-9._-]+(?:\/[a-z0-9._-]+)?)\s+is not being published because version\s+([^\s]+)\s+is already published on npm/gi;
  for (const match of output.matchAll(re)) {
    skipped.add(`${match[1]}@${match[2]}`);
  }
  return skipped;
}

function defaultRunAttempt() {
  return new Promise((resolve) => {
    const child = spawn('pnpm', ['pub'], {
      stdio: ['inherit', 'pipe', 'pipe'],
      env: process.env,
    });
    let combined = '';
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
      combined += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
      combined += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${msg}\n`);
      resolve({ code: 1, output: `${combined}\n${msg}` });
    });
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output: combined });
    });
  });
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runPublishWithRetry({
  runAttempt = defaultRunAttempt,
  sleep = defaultSleep,
  maxAttempts = 4,
  baseDelayMs = 15_000,
  log = (msg) => process.stderr.write(`${msg}\n`),
  emitStdout = (msg) => process.stdout.write(`${msg}\n`),
} = {}) {
  const totalAttempts = Number.isInteger(maxAttempts) && maxAttempts >= 1 ? maxAttempts : 4;
  const previouslyFailed = new Set();
  const recoveredTags = new Set();
  let lastCode = 1;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    const { code, output } = await runAttempt(attempt);

    // If a package failed with a 5xx on an earlier attempt but npm actually
    // committed it, changeset publish skips it on retry without emitting a
    // `New tag:` line. Emit the recovered tag line so changesets/action still
    // includes it in PUBLISHED_PACKAGES for GitHub release creation.
    if (previouslyFailed.size > 0) {
      const skipped = extractAlreadyPublishedPackages(output);
      for (const spec of skipped) {
        if (previouslyFailed.has(spec) && !recoveredTags.has(spec)) {
          recoveredTags.add(spec);
          previouslyFailed.delete(spec);
          emitStdout(`🦋  New tag:  ${spec}`);
        }
      }
    }

    if (code === 0) return 0;

    for (const spec of extractFailedPackages(output)) {
      if (!recoveredTags.has(spec)) previouslyFailed.add(spec);
    }

    lastCode = code;
    const retryable = isRetryablePublishError(output);
    if (!retryable || attempt >= totalAttempts) {
      if (!retryable) {
        log(`[publish-with-retry] Non-transient publish failure on attempt ${attempt}/${totalAttempts}; aborting without retry.`);
      } else {
        log(`[publish-with-retry] Transient publish failure persisted after ${totalAttempts} attempts.`);
      }
      return lastCode;
    }
    const delayMs = baseDelayMs * attempt;
    log(`[publish-with-retry] Transient publish error on attempt ${attempt}/${totalAttempts}; retrying remaining packages in ${Math.round(delayMs / 1000)}s...`);
    await sleep(delayMs);
  }
  return lastCode;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const maxAttempts = Number(process.env.PUBLISH_MAX_ATTEMPTS || 4);
  const baseDelayMs = Number(process.env.PUBLISH_RETRY_DELAY_MS || 15_000);
  const exitCode = await runPublishWithRetry({
    maxAttempts: Number.isInteger(maxAttempts) && maxAttempts >= 1 ? maxAttempts : 4,
    baseDelayMs: Number.isFinite(baseDelayMs) && baseDelayMs >= 0 ? baseDelayMs : 15_000,
  });
  process.exit(exitCode);
}

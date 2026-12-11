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

const TRANSIENT_PATTERNS = [
  /TLOG_CREATE_ENTRY_ERROR/i,
  /unexpected result from transparency log/i,
  /\bnpm error code E(?:429|500|502|503|504|TIMEDOUT|CONNRESET|AI_AGAIN|NOTFOUND)\b/i,
  /\b(?:429 Too Many Requests|500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout)\b/i,
  /\b(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket hang up)\b/i,
];

export function isRetryablePublishError(output) {
  return TRANSIENT_PATTERNS.some((pattern) => pattern.test(output));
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
} = {}) {
  let lastCode = 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { code, output } = await runAttempt(attempt);
    if (code === 0) return 0;
    lastCode = code;
    const retryable = isRetryablePublishError(output);
    if (!retryable || attempt === maxAttempts) {
      if (!retryable) {
        log(`[publish-with-retry] Non-transient publish failure on attempt ${attempt}/${maxAttempts}; aborting without retry.`);
      } else {
        log(`[publish-with-retry] Transient publish failure persisted after ${maxAttempts} attempts.`);
      }
      return lastCode;
    }
    const delayMs = baseDelayMs * attempt;
    log(`[publish-with-retry] Transient publish error on attempt ${attempt}/${maxAttempts}; retrying remaining packages in ${Math.round(delayMs / 1000)}s...`);
    await sleep(delayMs);
  }
  return lastCode;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const maxAttempts = Number(process.env.PUBLISH_MAX_ATTEMPTS || 4);
  const baseDelayMs = Number(process.env.PUBLISH_RETRY_DELAY_MS || 15_000);
  const exitCode = await runPublishWithRetry({
    maxAttempts: Number.isFinite(maxAttempts) && maxAttempts >= 1 ? maxAttempts : 4,
    baseDelayMs: Number.isFinite(baseDelayMs) && baseDelayMs >= 0 ? baseDelayMs : 15_000,
  });
  process.exit(exitCode);
}

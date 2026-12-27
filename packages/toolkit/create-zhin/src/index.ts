#!/usr/bin/env node
// Static imports here must stay dependency-free: on an older Node.js the dependencies of
// main.ts fail to even parse, before any version check of ours could run.
import { assertCreateNodeVersion } from './node-requirement.js';

try {
  assertCreateNodeVersion();
  await import('./main.js');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

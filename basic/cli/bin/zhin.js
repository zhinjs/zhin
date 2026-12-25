#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';

// Checked before loading the CLI: older versions fail on its dependencies or on the instance's
// Node flags with errors that never mention the version. Keep in sync with package.json#engines.
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 19)) {
  console.error(
    `zhin 需要 Node.js >=22.19.0，当前是 ${process.versions.node}。请先升级 Node.js：https://nodejs.org 或 nvm install 22\n`
    + `zhin requires Node.js >=22.19.0; current: ${process.versions.node}. Upgrade Node.js first.`,
  );
  process.exit(1);
}

// Suppress Node ExperimentalWarning (type-stripping / node:sqlite) before CLI load.
if (!globalThis.__zhinExperimentalWarningsSuppressed) {
  globalThis.__zhinExperimentalWarningsSuppressed = true;
  const originalEmit = process.emit.bind(process);
  process.emit = /** @type {typeof process.emit} */ ((event, ...args) => {
    if (
      event === 'warning'
      && args[0] instanceof Error
      && args[0].name === 'ExperimentalWarning'
    ) {
      return false;
    }
    return Reflect.apply(originalEmit, process, [event, ...args]);
  });
}

const cliEntry = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'cli.js');

if (!existsSync(cliEntry)) {
  console.error(
    '@zhin.js/cli is not built yet. Run: pnpm --filter @zhin.js/cli build',
  );
  process.exit(1);
}

await import(pathToFileURL(cliEntry).href);

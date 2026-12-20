import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * HMR of the module runtime on a real Bun process: the Bun adapter of `@zhin.js/plugin-runtime/js-runtime`
 * applies the generation revisions the runtime publishes (unit tests of the rewrite itself live in
 * `packages/im/plugin-runtime/tests/js-runtime/bun-module-hooks.test.ts`).
 */

const execFileAsync = promisify(execFile);
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'zhin-bun-hmr-')));
  temporary.push(directory);
  return directory;
}

/**
 * The `bun` executable (`ZHIN_TEST_BUN` or `bun` on PATH) when it is Bun 1.5 or later (the first
 * release with `node:sqlite`), or `undefined`: the real-Bun scenario is skipped then.
 */
function bunExecutable(): string | undefined {
  const explicit = process.env.ZHIN_TEST_BUN;
  let version: string;
  try {
    version = execFileSync(explicit || 'bun', ['--version'], { encoding: 'utf8' }).trim();
  } catch (error) {
    // CI sets ZHIN_TEST_BUN: a missing Bun there must fail, not skip.
    if (explicit) throw error;
    return undefined;
  }
  const [major = 0, minor = 0] = version.split('.').map(Number);
  if (major > 1 || (major === 1 && minor >= 5)) return explicit || 'bun';
  if (explicit) throw new Error(`ZHIN_TEST_BUN is Bun ${version}; the Bun scenario needs Bun 1.5 or later`);
  return undefined;
}

const bun = bunExecutable();

describe.skipIf(!bun)('on a real Bun process', () => {
  it('reloads a package-name import of a mounted workspace Plugin with its importer (#1250)', async () => {
    const root = await fixture();
    const runtimeEntry = new URL('../src/index.ts', import.meta.url).href;
    const scenario = join(root, 'cross-package-scenario.mjs');
    await writeFile(scenario, `
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NativeDevelopmentModuleRuntime } from ${JSON.stringify(runtimeEntry)};
const root = ${JSON.stringify(root)};
const weather = join(root, 'plugins/weather');
const shared = join(root, 'packages/shared');
const wttr = join(weather, 'src/wttr.ts');
const helper = join(root, 'tools/lookup/helper.ts');
const entry = join(root, 'tools/lookup/index.ts');
for (const directory of [join(weather, 'src'), shared, join(root, 'tools/lookup'), join(root, 'node_modules/@test')]) {
  await mkdir(directory, { recursive: true });
}
await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', imports: { '#config': './tools/lookup/config.ts' } }));
await writeFile(join(weather, 'package.json'), JSON.stringify({ name: '@test/weather', type: 'module', exports: { './wttr': './src/wttr.ts' } }));
await writeFile(join(shared, 'package.json'), JSON.stringify({ name: '@test/shared', type: 'module', exports: { './value': './value.ts' } }));
await symlink(weather, join(root, 'node_modules/@test/weather'), 'dir');
await symlink(shared, join(root, 'node_modules/@test/shared'), 'dir');
await writeFile(wttr, "export const forecast = 'v1';\\n");
await writeFile(join(shared, 'value.ts'), "export const value = 's1';\\n");
await writeFile(helper, "export const suffix = 'h1';\\n");
const config = join(root, 'tools/lookup/config.ts');
const lazy = join(root, 'tools/lookup/lazy.ts');
await writeFile(config, "export const config = 'c1';\\n");
await writeFile(lazy, "export const lazy = 'l1';\\n");
await writeFile(entry, [
  "import { forecast } from '@test/weather/wttr';",
  "import { value } from '@test/shared/value';",
  "import { suffix } from './helper.js';",
  "import { config } from '#config';",
  "export type Helper = typeof import('./helper.js');",
  "const name = 'lazy';",
  "const { lazy } = await import(\`./\${name}.js\`);",
  "export default [forecast, value, suffix, config, lazy].join(':');",
].join('\\n'));
const runtime = new NativeDevelopmentModuleRuntime({ projectRoot: root, watch: false, dependencyTracking: 'eager' });
const first = (await runtime.load(entry)).default;
runtime.updateRevisionableRoots?.([weather]);
await writeFile(wttr, "export const forecast = 'v2';\\n");
await runtime.invalidate(wttr);
const second = (await runtime.load(entry)).default;
await writeFile(helper, "export const suffix = 'h2';\\n");
await runtime.invalidate(helper);
const third = (await runtime.load(entry)).default;
await writeFile(config, "export const config = 'c2';\\n");
await runtime.invalidate(config);
await writeFile(lazy, "export const lazy = 'l2';\\n");
await runtime.invalidate(lazy);
const fourth = (await runtime.load(entry)).default;
await runtime.close();
process.stdout.write(JSON.stringify({ first, second, third, fourth }));
process.exit(0);
`);
    const { stdout } = await execFileAsync(bun!, [scenario], { cwd: process.cwd() });
    expect(JSON.parse(stdout)).toEqual({
      first: 'v1:s1:h1:c1:l1',
      second: 'v2:s1:h1:c1:l1',
      third: 'v2:s1:h2:c1:l1',
      fourth: 'v2:s1:h2:c2:l2',
    });
  }, 30_000);
});

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedTranspile, configureSourceTranspiler } from '../src/transpile-cache.js';

const builtEntry = join(import.meta.dirname, '../lib/index.js');

describe('transpile cache', () => {
  let root: string;
  let cacheDir: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'zhin-transpile-cache-'));
    cacheDir = join(root, '.zhin/cache/modules');
    configureSourceTranspiler({ cacheDir });
  });
  afterEach(async () => {
    configureSourceTranspiler({});
    await rm(root, { recursive: true, force: true });
  });

  it('transpiles a source once and keeps one file per source', async () => {
    const transpile = vi.fn(() => 'export {};\n// 中文\n');
    const first = cachedTranspile('/app/a.ts', 'one', 'strip', transpile);
    expect(cachedTranspile('/app/a.ts', 'one', 'strip', transpile)).toBe(first);
    expect(transpile).toHaveBeenCalledTimes(1);
    for (const [source, settings] of [['two', 'strip'], ['two', 'jsx']] as const) cachedTranspile('/app/a.ts', source, settings, transpile);
    expect(transpile).toHaveBeenCalledTimes(3);
    expect(await readdir(cacheDir)).toHaveLength(1);
    cachedTranspile('/app/b.ts', 'two', 'jsx', transpile);
    expect(transpile).toHaveBeenCalledTimes(4);
  });

  it('ignores an entry that was cut short or made from something else', async () => {
    const transpile = vi.fn(() => 'code');
    cachedTranspile('/app/a.ts', 'one', 'strip', transpile);
    const file = join(cacheDir, (await readdir(cacheDir))[0]!);
    const complete = await readFile(file, 'utf8');
    for (const content of ['', complete.slice(0, 20), complete.slice(0, -1), complete.slice(0, -4), '//other\ncode']) {
      await writeFile(file, content);
      transpile.mockClear();
      expect(cachedTranspile('/app/a.ts', 'one', 'strip', transpile)).toBe('code');
      expect(transpile).toHaveBeenCalledTimes(1);
    }
  });

  it('still transpiles when the cache cannot be written, and passes on failures', async () => {
    await writeFile(join(root, 'file'), '');
    configureSourceTranspiler({ cacheDir: join(root, 'file', 'cache') });
    expect(cachedTranspile('/app/a.ts', 'one', 'strip', () => 'code')).toBe('code');
    expect(cachedTranspile('/app/a.ts', 'one', 'strip', () => undefined)).toBeUndefined();
    expect(() => cachedTranspile('/app/a.ts', 'one', 'strip', () => { throw new SyntaxError('x'); })).toThrow(SyntaxError);
  });

  // Runs the built package in a fresh process: run `pnpm --filter @zhin.js/runtime build` first.
  it.skipIf(!existsSync(builtEntry))('loads .ts modules without the type stripper on the second start', async () => {
    await mkdir(join(root, 'commands'), { recursive: true });
    await writeFile(join(root, 'package.json'), '{"type":"module"}');
    await writeFile(join(root, 'commands/value.ts'), 'export const value: number = 41;\n');
    await writeFile(join(root, 'commands/index.ts'), "import { value } from './value.js';\nexport default (value + 1) as number;\n");
    await writeFile(join(root, 'commands/broken.ts'), 'export const = 1;\n');
    await writeFile(join(root, 'run.mjs'), `
      const { configureSourceTranspiler, ensureTypeScriptSpecifierRemap } = await import(${JSON.stringify(pathToFileURL(builtEntry).href)});
      configureSourceTranspiler({ cacheDir: ${JSON.stringify(cacheDir)} });
      ensureTypeScriptSpecifierRemap();
      const value = (await import('./commands/index.ts')).default;
      const stripper = process.moduleLoadList.some((name) => name.includes('amaro'));
      const error = await import('./commands/broken.ts').then(() => 'loaded', (reason) => reason.name + ' ' + String(reason.stack).includes('broken.ts'));
      console.log(JSON.stringify({ value, stripper, error }));
    `);
    const run = async () => JSON.parse((await promisify(execFile)(
      process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', join(root, 'run.mjs')], { cwd: root },
    )).stdout) as unknown;
    expect(await run()).toEqual({ value: 42, stripper: true, error: 'SyntaxError true' });
    expect(await run()).toEqual({ value: 42, stripper: false, error: 'SyntaxError true' });
  });
});

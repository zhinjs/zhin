import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildProjectAot } from '../src/libs/aot-build.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('buildProjectAot pnpm workspace compatibility', () => {
  it('links nested workspace plugin node_modules so AOT modules resolve private dependencies', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-aot-ws-'));
    tempDirs.push(root);

    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'demo-workspace',
        type: 'module',
        imports: {
          '#shared/*': './lib/*.ts',
        },
      }, null, 2),
      'utf8',
    );

    // Root shared helper referenced via package.json#imports
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib', 'helper.ts'), 'export const tag: string = "from-shared";\n', 'utf8');
    await writeFile(
      join(root, 'plugin.ts'),
      'import { tag } from "#shared/helper";\nexport const loadedTag = tag;\n',
      'utf8',
    );

    // Nested workspace plugin with a private dependency (like pnpm's plugins/media-ai/node_modules/sharp)
    const pluginDir = join(root, 'plugins', 'media-ai');
    await mkdir(join(pluginDir, 'src'), { recursive: true });
    await mkdir(join(pluginDir, 'node_modules', 'fake-sharp'), { recursive: true });
    await writeFile(
      join(pluginDir, 'package.json'),
      JSON.stringify({ name: 'media-ai', type: 'module' }, null, 2),
      'utf8',
    );
    await writeFile(
      join(pluginDir, 'node_modules', 'fake-sharp', 'package.json'),
      JSON.stringify({ name: 'fake-sharp', type: 'module', exports: './index.js' }, null, 2),
      'utf8',
    );
    await writeFile(
      join(pluginDir, 'node_modules', 'fake-sharp', 'index.js'),
      'export default function fakeSharp(input) { return `sharp:${input}`; }\n',
      'utf8',
    );
    await writeFile(
      join(pluginDir, 'src', 'index.ts'),
      'import sharp from "fake-sharp";\nexport const output: string = sharp("ok");\n',
      'utf8',
    );

    const first = await buildProjectAot(root);
    expect(first.filesCompiled).toBe(3);

    const compiledPlugin = join(root, '.zhin', 'dist', 'plugins', 'media-ai', 'src', 'index.js');
    const mod = await import(`${pathToFileURL(compiledPlugin).href}?v=1`);
    expect(mod.output).toBe('sharp:ok');

    const compiledRoot = join(root, '.zhin', 'dist', 'plugin.js');
    const rootMod = await import(`${pathToFileURL(compiledRoot).href}?v=1`);
    expect(rootMod.loadedTag).toBe('from-shared');
    const rootJs = await readFile(compiledRoot, 'utf8');
    const rootMap = await readFile(`${compiledRoot}.map`, 'utf8');
    expect(rootJs).toContain('//# sourceMappingURL=plugin.js.map');
    expect(rootMap).toContain('plugin.ts');

    // Incremental rebuild and clean rebuild stay idempotent and preserve source node_modules
    await buildProjectAot(root);
    await buildProjectAot(root, { clean: true });
    const sourceDep = await readFile(join(pluginDir, 'node_modules', 'fake-sharp', 'index.js'), 'utf8');
    expect(sourceDep).toContain('sharp:');
  });
});

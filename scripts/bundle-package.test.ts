import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleEntries, bundleOptions } from './bundle-package.mjs';

const temporary: string[] = [];
const agentRequire = createRequire(new URL('../packages/im/agent/package.json', import.meta.url));

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture(exportsField: Record<string, unknown>, files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zhin-bundle-package-'));
  temporary.push(root);
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@test/bundled', type: 'module', exports: exportsField }));
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext' } }));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), content);
  }
  return root;
}

describe('bundle-package', () => {
  it('maps every ./lib exports target to its source entry', async () => {
    const root = await fixture({
      '.': { types: './lib/index.d.ts', development: './src/index.ts', import: './lib/index.js' },
      './tool': { import: './lib/tool/index.js' },
      './package.json': './package.json',
    }, { 'src/index.ts': 'export const a = 1;\n', 'src/tool/index.ts': 'export const b = 2;\n' });
    expect(bundleEntries(root).entries).toEqual([
      { subpath: '.', out: 'index', source: 'src/index.ts', importTarget: './lib/index.js' },
      { subpath: './tool', out: 'tool/index', source: 'src/tool/index.ts', importTarget: './lib/tool/index.js' },
    ]);
  });

  it('refuses an exports target without a source file', async () => {
    const root = await fixture({ './missing': { import: './lib/missing.js' } }, {});
    expect(() => bundleEntries(root)).toThrow(/src\/missing\.ts/u);
  });

  it('keeps module state shared by several subpaths in one chunk, minifies output, and emits external source maps', async () => {
    const root = await fixture({
      '.': { import: './lib/index.js' },
      './tool': { import: './lib/tool/index.js' },
    }, {
      'src/state.ts': '/** Long comment stripped by minify */\nexport class Token {}\nexport const token = new Token();\n',
      'src/index.ts': "import { token } from './state.js';\nexport const rootToken = token;\n",
      'src/tool/index.ts': "import { token, Token } from '../state.js';\nexport const toolToken = token;\nexport const isTokenInstance = token instanceof Token;\n",
    });
    const esbuild = await import(pathToFileURL(agentRequire.resolve('esbuild')).href);
    const result = await esbuild.build(bundleOptions(root, bundleEntries(root).entries));
    const owners = Object.entries(result.metafile.outputs as Record<string, { inputs: Record<string, unknown> }>)
      .filter(([, output]) => 'src/state.ts' in output.inputs);
    expect(owners).toHaveLength(1);
    const [chunkRelPath] = owners[0]!;
    const chunkCode = await readFile(join(root, chunkRelPath), 'utf8');
    const chunkMap = await readFile(join(root, `${chunkRelPath}.map`), 'utf8');
    expect(chunkCode).not.toContain('Long comment stripped by minify');
    expect(chunkMap).toContain('Token');
    const rootModule = await import(pathToFileURL(join(root, 'lib/index.js')).href);
    const toolModule = await import(pathToFileURL(join(root, 'lib/tool/index.js')).href);
    expect(rootModule.rootToken).toBe(toolModule.toolToken);
    expect(toolModule.isTokenInstance).toBe(true);
  });
});

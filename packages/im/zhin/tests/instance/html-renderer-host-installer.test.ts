import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareHtmlRendererHost, resolveHtmlRendererFrom } from '../../src/instance/html-renderer-host-installer.js';

const roots: string[] = [];

/** An application whose node_modules holds the given packages (`name` → files). */
async function application(packages: Record<string, Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zhin-html-renderer-'));
  roots.push(root);
  await writeFile(join(root, 'package.json'), '{}');
  for (const [name, files] of Object.entries(packages)) {
    for (const [file, text] of Object.entries(files)) {
      const target = join(root, 'node_modules', name, file);
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, text);
    }
  }
  return root;
}

const components = {
  'package.json': JSON.stringify({
    name: '@zhin.js/components', type: 'module',
    exports: { './html': { import: './lib/html/index.js' }, './package.json': './package.json' },
  }),
  'lib/html/index.js': "export const createHtmlRenderer = () => ({ render: async (html) => ({ html }) });",
};
const engine = { 'package.json': JSON.stringify({ name: '@pixel.js/shotium', main: './index.js' }), 'index.js': '' };

describe('optional HTML renderer host', () => {
  beforeEach(() => { vi.spyOn(process, 'cwd').mockReturnValue(tmpdir()); });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  it('renders through @zhin.js/components/html when the engine is installed', async () => {
    vi.stubEnv('ZHIN_PROJECT_ROOT', await application({ '@zhin.js/components': components, '@pixel.js/shotium': engine }));
    const host = await prepareHtmlRendererHost();
    await expect(host!.render('<b>x</b>')).resolves.toEqual({ html: '<b>x</b>' });
  });

  it('is unavailable without the engine', async () => {
    expect(resolveHtmlRendererFrom(await application({ '@zhin.js/components': components }))).toBeUndefined();
    expect(resolveHtmlRendererFrom(await application({
      '@zhin.js/components': components, '@pixel.js/shotium': engine,
    }))).toMatch(/\/lib\/html\/index\.js$/u);
  });
});

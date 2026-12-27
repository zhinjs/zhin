import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NodePackageResolver } from '../src/package-resolver.js';

// `realpath` is what native `fs.promises.realpath` does to a Windows short path; on Linux and macOS
// the mock is what tells it apart from the loader's own algorithm.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    realpath: async (path: string) => (await actual.realpath(path)).replace(/SHORT~1/u, 'short-expanded'),
  };
});

it('resolves package roots to the paths the Node module loader uses', async () => {
  // Not canonicalized: on Windows CI the temporary directory itself is an 8.3 short path.
  const temporary = await mkdtemp(join(tmpdir(), 'zhin-loader-path-'));
  try {
    const project = join(temporary, 'SHORT~1');
    const stored = join(project, 'node_modules/.pnpm/fixture-plugin@1.0.0/node_modules/fixture-plugin');
    await mkdir(stored, { recursive: true });
    await writeFile(join(project, 'package.json'), JSON.stringify({
      name: 'fixture-project', type: 'module', dependencies: { 'fixture-plugin': '1.0.0' },
      zhin: { protocol: 1, type: 'plugin' },
    }));
    await writeFile(join(stored, 'package.json'), JSON.stringify({
      name: 'fixture-plugin', version: '1.0.0', main: './index.js',
      zhin: { protocol: 1, type: 'plugin' },
    }));
    await writeFile(join(stored, 'index.js'), '');
    await symlink(stored, join(project, 'node_modules/fixture-plugin'), 'junction');

    const resolver = await NodePackageResolver.create(project);
    const pkg = await resolver.resolve('fixture-plugin', await resolver.root(project));

    const loaded = createRequire(join(project, 'package.json')).resolve('fixture-plugin');
    expect(pkg.root).toBe(dirname(loaded));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

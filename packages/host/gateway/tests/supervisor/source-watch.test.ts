import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { SourceWatch, changedSource, listProjectSources } from '../../src/supervisor/source-watch.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zgw-source-'));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

it('lists sources, configuration and .env, not dependencies or runtime state', async () => {
  const root = await project({
    'plugin.ts': '', 'zhin.config.yml': '', '.env': '', 'commands/hello/index.tsx': '',
    'package.json': '{}', 'node_modules/x/index.js': '', '.zhin/state.json': '{}', 'data/bot.json': '', 'lib/plugin.js': '', 'photo.png': '',
  });
  expect([...(await listProjectSources(root)).keys()].map((path) => path.slice(root.length + 1).replaceAll('\\', '/')).sort())
    .toEqual(['.env', 'commands/hello/index.tsx', 'package.json', 'plugin.ts', 'zhin.config.yml']);
});

it('ignores output and state directories only where they are output and state', async () => {
  const root = await project({
    'package.json': '{}', 'lib/index.js': '', 'logs/a.json': '', 'commands/logs/index.ts': '', 'commands/data/index.ts': '',
    'plugins/x/package.json': '{}', 'plugins/x/dist/index.js': '', 'plugins/x/src/lib/a.ts': '',
    'node_modules/.modules.yaml': '',
  });
  expect([...(await listProjectSources(root)).keys()].map((path) => path.slice(root.length + 1).replaceAll('\\', '/')).sort()).toEqual([
    'commands/data/index.ts', 'commands/logs/index.ts', 'node_modules/.modules.yaml', 'package.json', 'plugins/x/package.json', 'plugins/x/src/lib/a.ts',
  ]);
});

it('names the added, changed or removed file', () => {
  const before = new Map([['/p/a.ts', '1'], ['/p/b.ts', '1']]);
  expect(changedSource('/p', before, before)).toBeUndefined();
  expect(changedSource('/p', before, new Map([...before, ['/p/b.ts', '2']]))).toBe('b.ts');
  expect(changedSource('/p', before, new Map([...before, ['/p/c.ts', '1']]))).toBe('c.ts');
  expect(changedSource('/p', before, new Map([['/p/a.ts', '1']]))).toBe('b.ts');
});

it('reports a save made after the baseline once, and nothing after disarm', async () => {
  const root = await project({ 'plugin.ts': 'a' });
  const onChange = vi.fn();
  const watch = new SourceWatch({ root, onChange, pollMs: 10 });
  watch.baseline();
  // Read by the baseline before the save below.
  await listProjectSources(root);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await writeFile(join(root, 'plugin.ts'), 'fixed');
  watch.arm();
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('plugin.ts'));
  await writeFile(join(root, 'plugin.ts'), 'again, longer');
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(onChange).toHaveBeenCalledOnce();

  watch.arm();
  watch.disarm();
  await writeFile(join(root, 'plugin.ts'), 'third version');
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(onChange).toHaveBeenCalledOnce();
});

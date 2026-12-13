import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildProjectFileTree, FILE_TREE_ENTRY_LIMIT, listProjectDirectory, searchProjectFiles, type FileTreeNode } from '../src/project-files.js';
import { dispatchRuntimeConsoleRpc } from '../src/console-rpc.js';

async function fixture(): Promise<{ root: string; outside: string; base: string }> {
  const base = await mkdtemp(path.join(tmpdir(), 'zhin-project-search-'));
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  await mkdir(path.join(root, 'commands/a/b/c/d'), { recursive: true });
  await mkdir(path.join(root, 'commands/node_modules'), { recursive: true });
  await mkdir(path.join(root, 'commands/.secret'), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(root, 'commands/a/b/c/d/deep-target.ts'), 'x');
  await writeFile(path.join(root, 'commands/node_modules/target-blocked.ts'), 'x');
  await writeFile(path.join(root, 'commands/.secret/target-dot.ts'), 'x');
  await writeFile(path.join(outside, 'target-outside.ts'), 'x');
  await symlink(outside, path.join(root, 'commands/linked'));
  await writeFile(path.join(root, 'plugin.ts'), 'x');
  return { root, outside, base };
}

it('lists a directory below the initial tree depth and refuses paths outside the allowlist', async () => {
  const { root, base } = await fixture();
  try {
    const top = await buildProjectFileTree(root);
    const commands = top.find(node => node.name === 'commands');
    // Three levels: commands/a/b, c is the cut-off leaf with no children.
    expect(JSON.stringify(commands)).not.toContain('deep-target.ts');
    const deep = await listProjectDirectory(root, 'commands/a/b/');
    // Only the requested subtree: c → d → deep-target.ts.
    const paths = (nodes: readonly FileTreeNode[] | undefined): string[] => (nodes ?? []).flatMap(node => [node.path, ...paths(node.children)]);
    expect(paths(deep ?? [])).toEqual(['commands/a/b/c', 'commands/a/b/c/d', 'commands/a/b/c/d/deep-target.ts']);
    expect(await listProjectDirectory(root, 'commands/node_modules')).toBeNull();
    expect(await listProjectDirectory(root, 'commands/.secret')).toBeNull();
    expect(await listProjectDirectory(root, 'commands/linked')).toBeNull();
    expect(await listProjectDirectory(root, '../outside')).toBeNull();
    expect(await listProjectDirectory(root, 'plugin.ts')).toBeNull();
    expect(await listProjectDirectory(root, 'data')).toBeNull();
  } finally { await rm(base, { recursive: true, force: true }); }
});

it('searches file names case-insensitively, skipping blocked, dot and escaping entries', async () => {
  const { root, base } = await fixture();
  try {
    const result = await searchProjectFiles(root, 'TARGET');
    expect(result.truncated).toBe(false);
    expect(result.matches.map(match => match.path)).toEqual(['commands/a/b/c/d/deep-target.ts']);
    expect((await searchProjectFiles(root, '  ')).matches).toEqual([]);
    const dirs = await searchProjectFiles(root, 'b');
    expect(dirs.matches).toContainEqual({ name: 'b', path: 'commands/a/b', type: 'directory' });
  } finally { await rm(base, { recursive: true, force: true }); }
});

it('caps the search at 200 matches and says it was cut short', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'zhin-project-search-cap-'));
  try {
    await mkdir(path.join(base, 'commands'), { recursive: true });
    await Promise.all(Array.from({ length: 205 }, (_, index) => writeFile(path.join(base, 'commands', `hit-${index}.ts`), 'x')));
    const result = await searchProjectFiles(base, 'hit-');
    expect(result.matches).toHaveLength(200);
    expect(result.truncated).toBe(true);
  } finally { await rm(base, { recursive: true, force: true }); }
});

it('files:tree routes path and query to the Host and reports refusals with a code', async () => {
  const calls: string[] = [];
  const ctx = {
    authScope: 'full' as const,
    listPages: async () => [],
    listProjectFiles: async () => [{ name: 'root', path: 'root', type: 'file' }],
    listProjectDirectory: async (dir: string) => { calls.push(`dir:${dir}`); return dir === 'commands' ? [] : null; },
    searchProjectFiles: async (query: string) => { calls.push(`q:${query}`); return { matches: [], truncated: false }; },
  };
  const reply = async (message: Record<string, unknown>) => (await dispatchRuntimeConsoleRpc({ type: 'files:tree', requestId: 1, ...message }, ctx))[0] as Record<string, unknown>;
  expect((await reply({ path: 'commands' })).data).toEqual({ path: 'commands', tree: [] });
  expect(await reply({ path: 'data' })).toMatchObject({ code: 'files_directory_invalid' });
  expect((await reply({ query: ' foo ' })).data).toEqual({ matches: [], truncated: false });
  expect(await reply({ query: 'x'.repeat(201) })).toMatchObject({ code: 'files_query_invalid' });
  expect((await reply({})).data).toEqual({ tree: [{ name: 'root', path: 'root', type: 'file' }] });
  expect(calls).toEqual(['dir:commands', 'dir:data', 'q:foo']);
});

it('stops listing past the entry budget and leaves the rest for the page to list on its own', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'zhin-project-tree-budget-'));
  try {
    await mkdir(path.join(base, 'commands/a-wide'), { recursive: true });
    await mkdir(path.join(base, 'commands/z-later/inner'), { recursive: true });
    await writeFile(path.join(base, 'commands/z-later/inner/file.ts'), 'x');
    await Promise.all(Array.from({ length: FILE_TREE_ENTRY_LIMIT }, (_, index) => writeFile(path.join(base, 'commands/a-wide', `f-${index}.ts`), 'x')));
    const tree = await listProjectDirectory(base, 'commands');
    const wide = tree?.find(node => node.name === 'a-wide');
    const later = tree?.find(node => node.name === 'z-later');
    // Both entries of commands/ are listed; the budget runs out inside a-wide, which is left cut off
    // (not half listed), and so is z-later.
    expect(wide).toEqual({ name: 'a-wide', path: 'commands/a-wide', type: 'directory', children: [] });
    expect((await listProjectDirectory(base, 'commands/a-wide'))?.length).toBe(FILE_TREE_ENTRY_LIMIT);
    expect(later).toEqual({ name: 'z-later', path: 'commands/z-later', type: 'directory', children: [] });
    expect(await listProjectDirectory(base, 'commands/z-later')).toEqual([
      { name: 'inner', path: 'commands/z-later/inner', type: 'directory', children: [{ name: 'file.ts', path: 'commands/z-later/inner/file.ts', type: 'file' }] },
    ]);
  } finally { await rm(base, { recursive: true, force: true }); }
});

it('says the search may be incomplete when it skips a directory past the depth limit', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'zhin-project-search-depth-'));
  try {
    const deep = path.join(base, 'commands', ...Array.from({ length: 14 }, (_, index) => `d${index}`));
    await mkdir(deep, { recursive: true });
    await writeFile(path.join(deep, 'needle.ts'), 'x');
    const result = await searchProjectFiles(base, 'needle');
    expect(result.matches).toEqual([]);
    expect(result.truncated).toBe(true);
    // An empty directory at the limit hides nothing.
    const empty = await mkdtemp(path.join(tmpdir(), 'zhin-project-search-empty-'));
    try {
      await mkdir(path.join(empty, 'commands', ...Array.from({ length: 13 }, (_, index) => `e${index}`)), { recursive: true });
      expect((await searchProjectFiles(empty, 'needle')).truncated).toBe(false);
    } finally { await rm(empty, { recursive: true, force: true }); }
  } finally { await rm(base, { recursive: true, force: true }); }
});

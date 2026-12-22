import { mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientModuleArtifact } from '@zhin.js/console/plugin';
import { TypeScriptClientBuilder } from '../../src/client-build/index.js';
import * as metadataWorker from '../../src/client-build/metadata-worker.js';

vi.mock('../../src/client-build/metadata-worker.js', async (original) => {
  const actual = await original<typeof metadataWorker>();
  return { ...actual, readClientMetadata: vi.fn(actual.readClientMetadata) };
});

const PAGE = `import { definePage } from '@zhin.js/console/plugin';
import { label } from './label.js';
export const meta = definePage({ title: 'Hello', order: 3 });
export default function Page() { return <p>{label}</p>; }
`;
const BLUEPRINT = `import { definePageBlueprint } from '@zhin.js/console/plugin';
import { title } from './title.js';
export default definePageBlueprint({ title });
`;

describe('Console page build cache', () => {
  let root: string;
  let page: string;
  const builds = vi.mocked(metadataWorker.readClientMetadata);

  /** A builder as a new process would create it. */
  const load = (source = page, options: { basePath?: string; localName?: string } = {}): Promise<ClientModuleArtifact> => (
    new TypeScriptClientBuilder({
      projectRoot: root,
      outDir: join(root, '.zhin/client'),
      cacheDir: join(root, '.zhin/cache/console-pages'),
      ...(options.basePath ? { consoleBasePath: options.basePath } : {}),
    }).load<ClientModuleArtifact>(source, { owner: 'root', feature: 'zhin.page', localName: options.localName ?? 'hello' } as never)
  );
  /** Past the clock lag allowed for change times, so an edit does not count as made during the build. */
  const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 80); });
  const edit = async (file: string, content: string): Promise<void> => {
    await mkdir(resolve(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), content);
    await settle();
  };
  const expectBuilds = async (count: number, run: () => Promise<unknown>): Promise<void> => {
    builds.mockClear();
    await run();
    expect(builds).toHaveBeenCalledTimes(count);
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'zhin-page-cache-'));
    page = join(root, 'pages/hello/index.tsx');
    await writeFile(join(root, 'package.json'), '{"name":"app","type":"module"}');
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    await edit('pages/hello/label.ts', "export const label = 'one';\n");
    await edit('pages/hello/index.tsx', PAGE);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('reuses an unchanged page and returns the same artifact', async () => {
    const first = await load();
    let second: ClientModuleArtifact | undefined;
    await expectBuilds(0, async () => { second = await load(); });
    expect(second).toEqual(first);
    expect(second?.metadata).toEqual({ title: 'Hello', order: 3 });
  });

  it('reuses blueprint pages including the blueprint', async () => {
    await edit('pages/status/title.ts', "export const title = 'Status';\n");
    await edit('pages/status/index.ts', BLUEPRINT);
    const source = join(root, 'pages/status/index.ts');
    const first = await load(source);
    expect(first.blueprint).toBeDefined();
    await expectBuilds(0, async () => { expect(await load(source)).toEqual(first); });
    await edit('pages/status/title.ts', "export const title = 'Changed';\n");
    await expectBuilds(1, async () => { expect((await load(source)).blueprint).toMatchObject({ title: 'Changed' }); });
  });

  it.each([
    ['an imported module', 'pages/hello/label.ts', "export const label = 'two';\n"],
    ['the lockfile', 'pnpm-lock.yaml', 'lockfileVersion: 9 # upgraded\n'],
    ['the package manifest', 'package.json', '{"name":"app","type":"module","version":"2.0.0"}'],
    ['a new tsconfig', 'tsconfig.json', '{"compilerOptions":{"jsx":"react-jsx"}}'],
    ['a new sibling that could shadow an import', 'pages/hello/label.tsx', 'export const label = 1;\n'],
    ['a new prebuilt bundle', 'pages/hello/index.bundle.js', 'export function register() {}\n'],
  ])('builds again after a change to %s', async (_name, file, content) => {
    await load();
    await edit(file, content);
    await expectBuilds(1, load);
    await expectBuilds(0, load);
  });

  it('caches a page that imports a file with a query suffix', async () => {
    await edit('pages/hello/index.tsx', PAGE.replace('./label.js', './plain.js?x'));
    await edit('pages/hello/plain.js', "export const label = 'one';\n");
    await load();
    await expectBuilds(0, load);
    await edit('pages/hello/plain.js', "export const label = 'two';\n");
    await expectBuilds(1, load);
  });

  it('follows extended tsconfig files', async () => {
    await edit('base.json', '{"compilerOptions":{"target":"es2022"}}');
    await edit('tsconfig.json', '{"extends":"./base.json"}');
    await load();
    await edit('base.json', '{"compilerOptions":{"target":"es2021"}}');
    await expectBuilds(1, load);
  });

  it('builds again when the emitted asset is missing or altered', async () => {
    const outDir = join(root, '.zhin/client');
    const { hash } = await load();
    const asset = join(outDir, (await readdir(outDir)).find((name) => name.includes(hash))!);
    const built = await readFile(asset, 'utf8');
    await unlink(asset);
    await expectBuilds(1, load);
    await writeFile(asset, 'tampered');
    await expectBuilds(1, load);
    expect(await readFile(asset, 'utf8')).toBe(built);
  });

  it('keeps builds with other settings apart', async () => {
    await load();
    await expectBuilds(1, () => load(page, { basePath: '/console/' }));
    await expectBuilds(1, () => load(page, { localName: 'other' }));
  });

  it('ignores a damaged record', async () => {
    await load();
    const directory = join(root, '.zhin/cache/console-pages');
    for (const name of await readdir(directory)) await writeFile(join(directory, name), '{');
    await expectBuilds(1, load);
  });

  it('does not record a build whose input changed meanwhile', async () => {
    builds.mockImplementationOnce(async () => {
      await writeFile(join(root, 'pages/hello/label.ts'), "export const label = 'raced';\n");
      return { title: 'Hello' };
    });
    await load();
    await settle();
    await expectBuilds(1, load);
  });

  it('builds again when the page directory is linked elsewhere', async () => {
    await edit('v1/index.tsx', PAGE);
    await edit('v1/label.ts', "export const label = 'v1';\n");
    await edit('v2/index.tsx', PAGE);
    await edit('v2/label.ts', "export const label = 'v1';\n");
    const link = join(root, 'pages/linked');
    await symlink(join(root, 'v1'), link, 'junction');
    await settle();
    await load(join(link, 'index.tsx'));
    await expectBuilds(0, () => load(join(link, 'index.tsx')));
    await unlink(link);
    await symlink(join(root, 'v2'), link, 'junction');
    await expectBuilds(1, () => load(join(link, 'index.tsx')));
  });

  it('builds again when a linked workspace package points its exports elsewhere', async () => {
    const manifest = (entry: string) => JSON.stringify({ name: 'lib', type: 'module', exports: entry });
    await edit('packages/lib/a.js', "export const label = 'a';\n");
    await edit('packages/lib/b.js', "export const label = 'b';\n");
    await edit('packages/lib/package.json', manifest('./a.js'));
    await mkdir(join(root, 'node_modules'));
    await symlink(join(root, 'packages/lib'), join(root, 'node_modules/lib'), 'junction');
    await edit('pages/hello/index.tsx', PAGE.replace('./label.js', 'lib'));
    await load();
    await expectBuilds(0, load);
    await edit('packages/lib/package.json', manifest('./b.js'));
    await expectBuilds(1, load);
  });

  it('notices changes outside a project root that is a link', async () => {
    const outer = root;
    try {
      await edit('deep/er/app/package.json', '{"name":"app","type":"module"}');
      await edit('deep/er/app/pnpm-lock.yaml', 'lockfileVersion: 9\n');
      await edit('deep/er/shared.ts', "export const label = 'one';\n");
      await edit('deep/er/app/pages/hello/index.tsx', PAGE.replace('./label.js', '../../../shared.js'));
      await symlink(join(outer, 'deep/er/app'), join(outer, 'link'), 'junction');
      await settle();
      root = join(outer, 'link');
      const source = join(root, 'pages/hello/index.tsx');
      await load(source);
      await expectBuilds(0, () => load(source));
      root = outer;
      await edit('deep/er/shared.ts', "export const label = 'two';\n");
      root = join(outer, 'link');
      await expectBuilds(1, () => load(source));
    } finally {
      root = outer;
    }
  });

  it('never caches a project without a lockfile', async () => {
    await unlink(join(root, 'pnpm-lock.yaml'));
    await load();
    await expectBuilds(1, load);
    expect(existsSync(join(root, '.zhin/cache/console-pages'))).toBe(false);
  });
});

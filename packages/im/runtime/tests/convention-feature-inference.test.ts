import { mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONVENTION_FEATURE_PACKAGES,
  conventionDiagnostics,
  conventionFeature,
  findMisplacedCapabilityFiles,
  inferConventionFeatureReferences,
  NodePackageResolver,
  PackageResolutionError,
  ProjectGraphService,
  parsePackageJson,
} from '../src/index.js';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('convention Feature inference', () => {
  it('maps each present convention directory to its Feature package', async () => {
    const root = await directoryWith(['commands/demo', 'tools/search', 'skills/greet', 'pages/index', 'notes']);
    expect(inferConventionFeatureReferences(root, { type: 'plugin' })).toEqual([
      { package: '@zhin.js/command', directory: 'commands' },
      { package: '@zhin.js/tool', directory: 'tools' },
      { package: '@zhin.js/skill', directory: 'skills' },
      { package: '@zhin.js/console', feature: 'page', optional: true, directory: 'pages' },
    ]);
    expect(CONVENTION_FEATURE_PACKAGES.middlewares).toBe('@zhin.js/middleware');
  });

  it('only maps directories to packages that exist in this workspace', async () => {
    const packagesRoot = fileURLToPath(new URL('../../..', import.meta.url));
    const names = new Set<string>();
    for (const group of await readdir(packagesRoot)) {
      for (const directory of await readdir(join(packagesRoot, group)).catch(() => [])) {
        const source = await readFile(join(packagesRoot, group, directory, 'package.json'), 'utf8').catch(() => undefined);
        if (source) names.add((JSON.parse(source) as { name: string }).name);
      }
    }
    expect(Object.values(CONVENTION_FEATURE_PACKAGES).filter((name) => !names.has(name))).toEqual([]);
  });

  it('maps schedules/ to the named schedule provider of @zhin.js/core', async () => {
    const root = await directoryWith(['schedules/daily']);
    expect(inferConventionFeatureReferences(root, { type: 'plugin' })).toEqual([
      { package: '@zhin.js/core', feature: 'schedule', directory: 'schedules' },
    ]);
    expect(CONVENTION_FEATURE_PACKAGES.schedules).toBe('@zhin.js/core');
    expect(conventionFeature('schedules')).toEqual({ package: '@zhin.js/core', feature: 'schedule' });
    expect(conventionFeature('commands')).toEqual({ package: '@zhin.js/command' });
  });

  it('maps pages/nav and pages/footer to the layout provider of @zhin.js/console', async () => {
    const page = { package: '@zhin.js/console', feature: 'page', optional: true, directory: 'pages' };
    const layout = { ...page, feature: 'layout' };
    expect(inferConventionFeatureReferences(await directoryWith(['pages/nav']), { type: 'plugin' })).toEqual([layout]);
    expect(inferConventionFeatureReferences(await directoryWith(['pages/nav', 'pages/index']), { type: 'plugin' })).toEqual([page, layout]);
    expect(inferConventionFeatureReferences(await directoryWith(['pages']), { type: 'plugin' })).toEqual([]);
  });

  it('does not infer when features is listed, even as an empty list', async () => {
    const root = await directoryWith(['commands/demo', 'handlers/message']);
    const manifest = { type: 'plugin', features: [{ package: '@zhin.js/command', api: '^1.2.0', optional: true }] };
    expect(inferConventionFeatureReferences(root, manifest)).toEqual([]);
    expect(inferConventionFeatureReferences(root, { type: 'plugin', features: [] })).toEqual([]);
  });

  it('treats a parsed manifest without features as omitted and infers nothing for Features or isolated Plugins', async () => {
    const root = await directoryWith(['commands/demo']);
    const omitted = parsePackageJson({ name: 'demo', zhin: { protocol: 1, type: 'plugin' } }, 'package.json').zhin;
    expect(omitted).toMatchObject({ features: [], featuresOmitted: true });
    expect(inferConventionFeatureReferences(root, omitted)).toEqual([
      { package: '@zhin.js/command', directory: 'commands' },
    ]);
    const listed = parsePackageJson({ name: 'demo', zhin: { protocol: 1, type: 'plugin', features: [] } }, 'package.json').zhin;
    expect('featuresOmitted' in listed).toBe(false);
    expect(inferConventionFeatureReferences(root, { type: 'feature' })).toEqual([]);
    expect(inferConventionFeatureReferences(root, { type: 'plugin', runtime: 'isolated' })).toEqual([]);
  });
});

describe('Project Graph with inferred Features', () => {
  it('mounts the Feature implied by a convention directory when features is omitted', async () => {
    const root = await project({ dependencies: { '@zhin.js/command': 'workspace:*' } }, ['commands/demo']);
    const graph = await inspect(root);
    expect(graph.root.features.map((item) => [item.package.name, item.inferredFrom, item.reference])).toEqual([
      ['@zhin.js/command', 'commands', { package: '@zhin.js/command' }],
    ]);
  });

  it('loads a Plugin with a hooks directory, which has no Feature provider', async () => {
    const root = await project({}, ['hooks/audit']);
    const graph = await inspect(root);
    expect(graph.root.features).toEqual([]);
  });

  it('uses an explicit features entry with its api range instead of inferring the package', async () => {
    const root = await project({
      dependencies: { '@zhin.js/command': 'workspace:*' },
      features: [{ package: '@zhin.js/command', api: '^1.0.0' }],
    }, ['commands/demo']);
    const graph = await inspect(root);
    expect(graph.root.features.map((item) => [item.package.name, item.inferredFrom, item.reference.api])).toEqual([
      ['@zhin.js/command', undefined, '^1.0.0'],
    ]);
  });

  it('fails like a missing declared Feature and names the directory when features is omitted', async () => {
    const root = await project({}, ['commands/demo']);
    const failure = inspect(root);
    await expect(failure).rejects.toBeInstanceOf(PackageResolutionError);
    await expect(failure).rejects.toThrow(
      /references @zhin\.js\/command in zhin manifest but does not declare it as a package dependency; run pnpm add @zhin\.js\/command.*inferred from the convention directory commands\//,
    );
  });

  it('keeps a listed features array authoritative even when the directory Feature is installed', async () => {
    const root = await project({ dependencies: { '@zhin.js/command': 'workspace:*' }, features: [] }, ['commands/demo']);
    const graph = await inspect(root);
    expect(graph.root.features).toEqual([]);
  });

  it('skips agents/ when the optional Agent tier is not installed and mounts its named provider when it is', async () => {
    const without = await project({}, ['agents/helper']);
    expect((await inspect(without)).root.features).toEqual([]);

    const withAgent = await project({ dependencies: { '@zhin.js/agent': 'workspace:*' } }, ['agents/helper']);
    await writeJson(join(withAgent, 'packages/agent/package.json'), {
      name: '@zhin.js/agent',
      zhin: { protocol: 1, type: 'feature', featureApi: '1.0.0', providers: { agent: { entry: './agent.ts' } } },
    });
    const graph = await inspect(withAgent);
    expect(graph.root.features.map((item) => [item.package.name, item.inferredFrom, item.reference, item.provider.entry])).toEqual([
      ['@zhin.js/agent', 'agents', { package: '@zhin.js/agent', feature: 'agent', optional: true }, './agent.ts'],
    ]);
  });

  it('keeps loading as before when features is listed and the directory Feature is not installed', async () => {
    const root = await project({ features: [] }, ['commands/demo']);
    const graph = await inspect(root);
    expect(graph.root.features).toEqual([]);
  });
});

describe('convention diagnostics', () => {
  const node = { name: 'demo', inferred: true, features: new Set<string>() };

  it('names the directory whose Feature is not mounted and how to mount it', async () => {
    const root = await directoryWith(['commands/demo', 'pages/index', 'agents/helper']);
    expect(conventionDiagnostics({ ...node, root, features: new Set(['@zhin.js/command']) })).toEqual([
      'demo: pages/ is not loaded because @zhin.js/console is not a dependency of the plugin; add it to peerDependencies (and install it).',
    ]);
    const listed = conventionDiagnostics({ ...node, root, inferred: false, features: new Set(['@zhin.js/command', '@zhin.js/agent#agent']) });
    expect(listed).toEqual([expect.stringContaining('does not list { "package": "@zhin.js/console", "feature": "page" }')]);
  });

  it('says nothing about installed packages, isolated plugins and directories served by a local Feature', async () => {
    const root = await directoryWith(['node_modules/demo/pages/index', 'pages/index']);
    expect(conventionDiagnostics({ ...node, root: join(root, 'node_modules/demo') })).toEqual([]);
    expect(conventionDiagnostics({ ...node, root, runtime: 'isolated' })).toEqual([]);
    expect(conventionDiagnostics({ ...node, root, features: new Set(['@acme/pages']) })).toEqual([]);
  });

  it('finds capability files outside the layout and leaves helpers alone', async () => {
    const root = await directoryWith([]);
    const files: Record<string, string> = {
      'commands/loose.ts': 'export default 1;',
      'commands/other/main.ts': 'const a = 1;\nexport { a as default };',
      'command/typo/index.ts': 'export default 1;',
      'tools/index.ts': 'export default 1;',
      'tools/view/index.jsx': 'export default 1;',
      'components/Button.tsx': 'export default 1;',
      'commands/shared.ts': 'export const helper = 1;',
      'commands/ok/index.ts': 'export default 1;',
      'commands/ok/parse.ts': 'export default 1;',
      'commands/_draft.ts': 'export default 1;',
      'commands/ok.test.ts': 'export default 1;',
      'pages/shared/Chart.tsx': 'export default function Chart() { return null; }',
      'pages/feeds.tsx': "export const meta = definePage({ title: 'Feeds' });\nexport default function Feeds() { return null; }",
    };
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(root, file, '..'), { recursive: true });
      await writeFile(join(root, file), content);
    }
    expect(findMisplacedCapabilityFiles(root)).toEqual([
      { file: 'commands/loose.ts', expected: 'commands/loose/index.ts' },
      { file: 'commands/other/main.ts', expected: 'commands/other/index.ts' },
      { file: 'command/typo/index.ts', expected: 'commands/typo/index.ts' },
      { file: 'tools/index.ts', expected: 'tools/<name>/index.ts' },
      { file: 'tools/view/index.jsx', expected: 'tools/view/index.tsx' },
      { file: 'pages/feeds.tsx', expected: 'pages/feeds/index.tsx' },
    ]);
  });

  it('warns once while the project graph is built', async () => {
    const root = await project({ features: [] }, ['commands/demo']);
    const warnings: string[] = [];
    const listener = (warning: Error & { code?: string }) => {
      if (warning.code === 'ZHIN_CONVENTION_NOT_LOADED') warnings.push(warning.message);
    };
    process.on('warning', listener);
    try {
      const name = `@test/warned-${Date.now()}`;
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
      await writeJson(join(root, 'package.json'), { ...manifest, name });
      await inspect(root);
      await inspect(root);
      await new Promise((resolve) => setImmediate(resolve));
      expect(warnings).toEqual([expect.stringContaining(`${name}: commands/ is not loaded`)]);
    } finally {
      process.off('warning', listener);
    }
  });

  it('loads the pages of a project that only depends on zhin.js', async () => {
    const root = await directoryWith(['pages/index']);
    await writeJson(join(root, 'package.json'), {
      name: '@test/root', dependencies: { 'zhin.js': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin' },
    });
    await writeJson(join(root, 'packages/zhin/package.json'), {
      name: 'zhin.js', dependencies: { '@zhin.js/console': 'workspace:*', '@zhin.js/core': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin' },
    });
    await writeJson(join(root, 'packages/core/package.json'), {
      name: '@zhin.js/core', zhin: { protocol: 1, type: 'plugin', features: [] },
    });
    await writeJson(join(root, 'packages/console/package.json'), {
      name: '@zhin.js/console',
      zhin: { protocol: 1, type: 'feature', featureApi: '1.0.0', providers: { page: { entry: './page.ts' } } },
    });
    const graph = await inspect(await realpath(root));
    expect(graph.root.features.map((item) => [item.package.name, item.provider.entry])).toEqual([['@zhin.js/console', './page.ts']]);
  });
});

async function directoryWith(directories: readonly string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zhin-feature-inference-'));
  temporary.push(root);
  for (const directory of directories) await mkdir(join(root, directory), { recursive: true });
  return root;
}

async function project(
  input: { dependencies?: Record<string, string>; features?: unknown[] },
  directories: readonly string[],
): Promise<string> {
  const root = await directoryWith(directories);
  await writeJson(join(root, 'package.json'), {
    name: '@test/root',
    ...(input.dependencies ? { dependencies: input.dependencies } : {}),
    zhin: {
      protocol: 1,
      type: 'plugin',
      entry: './plugin.ts',
      platformFeatures: false,
      ...(input.features ? { features: input.features } : {}),
    },
  });
  await writeJson(join(root, 'packages/command/package.json'), {
    name: '@zhin.js/command',
    zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
  });
  return realpath(root);
}

async function inspect(root: string) {
  const resolver = await NodePackageResolver.create(root);
  return new ProjectGraphService(resolver).inspect(root, { configVersion: 2, plugins: {} });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defineFeatureProvider, definePlugin, featureId } from '@zhin.js/kernel';
import commandFeature, { CommandIndex, commandFeatureId, defineCommand } from '@zhin.js/command';
import { RootRuntime, type ModuleRuntime } from '../src/index.js';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true })));
});

const markerFeatureId = featureId('test.marker');
const markerFeature = defineFeatureProvider<never, { readonly owners: number }>({
  protocol: 1,
  id: markerFeatureId,
  authoring: { conventions: [], validate: (value) => value as never },
  runtime: { project: (slots) => ({ value: { owners: slots.length } }) },
});

describe('a package with several named Feature providers', () => {
  it('loads each provider once and mounts both on the Plugin that references them', async () => {
    const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-runtime-bundle-')));
    temporary.push(project);
    await writeJson(join(project, 'package.json'), {
      name: '@test/root',
      dependencies: { '@test/a': 'workspace:*', '@test/bundle': 'workspace:*' },
      zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
    });
    await writeJson(join(project, 'plugins/a/package.json'), {
      name: '@test/a',
      dependencies: { '@test/bundle': 'workspace:*' },
      zhin: {
        protocol: 1,
        type: 'plugin',
        entry: './plugin.ts',
        features: [{ package: '@test/bundle', feature: 'command' }, { package: '@test/bundle', feature: 'marker' }],
      },
    });
    await writeJson(join(project, 'packages/bundle/package.json'), {
      name: '@test/bundle',
      zhin: {
        protocol: 1,
        type: 'feature',
        featureApi: '1.0.0',
        providers: { command: { entry: './command.ts' }, marker: { entry: './marker.ts' } },
      },
    });
    for (const file of ['plugin.ts', 'plugins/a/plugin.ts', 'plugins/a/commands/a/status/index.ts', 'packages/bundle/command.ts', 'packages/bundle/marker.ts']) {
      await touch(join(project, file));
    }
    const modules = new FakeModuleRuntime();
    modules.set(join(project, 'plugin.ts'), { default: definePlugin({ name: 'root' }) });
    modules.set(join(project, 'plugins/a/plugin.ts'), { default: definePlugin({ name: 'a' }) });
    modules.set(join(project, 'plugins/a/commands/a/status/index.ts'), {
      default: defineCommand({ execute: ({ owner }) => owner.id }),
    });
    modules.set(join(project, 'packages/bundle/command.ts'), { default: commandFeature });
    modules.set(join(project, 'packages/bundle/marker.ts'), { default: markerFeature });

    const runtime = new RootRuntime({
      config: { configVersion: 2, plugins: { a: '@test/a' } },
      projectRoot: project,
      modules,
      environment: { name: 'test', mode: 'test', platform: 'node' },
    });
    await runtime.start();
    try {
      const index = runtime.snapshot.projections.get(commandFeatureId);
      expect(index).toBeInstanceOf(CommandIndex);
      await expect((index as CommandIndex).execute('a status')).resolves.toBe('root/a');
      expect(runtime.snapshot.projections.get(markerFeatureId)).toEqual({ owners: 0 });
      expect(modules.loadCount(join(project, 'packages/bundle/command.ts'))).toBe(1);
      expect(modules.loadCount(join(project, 'packages/bundle/marker.ts'))).toBe(1);
    } finally {
      await runtime.stop();
    }
  });
});

class FakeModuleRuntime implements ModuleRuntime {
  readonly #modules = new Map<string, unknown>();
  readonly #loads = new Map<string, number>();

  set(source: string, value: unknown): void {
    this.#modules.set(source, value);
  }

  async load<T>(source: string): Promise<T> {
    if (!this.#modules.has(source)) throw new Error(`Missing fake module: ${source}`);
    this.#loads.set(source, (this.#loads.get(source) ?? 0) + 1);
    return this.#modules.get(source) as T;
  }

  affectedSources(source: string): readonly string[] {
    return [source];
  }

  invalidate(): void {}

  async close(): Promise<void> {}

  loadCount(source: string): number {
    return this.#loads.get(source) ?? 0;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function touch(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, '');
}

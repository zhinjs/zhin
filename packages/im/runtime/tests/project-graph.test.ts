import { realpathSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ManifestValidationError,
  NodePackageResolver,
  PackageContractError,
  PackageResolutionError,
  ProjectGraphService,
  parsePackageJson,
} from '../src/index.js';

async function realpathResolved(path: string): Promise<string> {
  return realpathSync(path);
}

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('static Project Graph', () => {
  it('names the plugins of a cycle instead of their directories', async () => {
    const root = await project({
      root: { name: '@test/root', zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' } },
      features: [], plugins: [],
    });
    const resolver = await NodePackageResolver.create(root);
    await expect(new ProjectGraphService(resolver).inspect(root, { configVersion: 2, plugins: { self: '@test/root' } }))
      .rejects.toThrow(/Plugin cycle detected: @test\/root -> @test\/root$/u);
  });

  it('keeps the flat package graph separate from the recursive Plugin tree', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: {
          '@test/command': 'workspace:*',
          '@test/child': 'workspace:*',
        },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@test/command' }],
          plugins: [{ package: '@test/child', instanceKey: 'child' }],
        },
      },
      features: [{
        directory: 'command',
        json: {
          name: '@test/command',
          zhin: { protocol: 1, type: 'feature', entry: './index.ts' },
        },
      }],
      plugins: [{
        directory: 'child',
        json: {
          name: '@test/child',
          zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
        },
      }],
    });

    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    expect(graph.root.children[0]?.id).toBe('root/child');
    expect(graph.root.features[0]?.package.name).toBe('@test/command');
    expect(graph.buildOrder.map((pkg) => pkg.name)).toEqual([
      '@test/command',
      '@test/child',
      '@test/root',
    ]);
  });

  it('reads @zhin.js/page and @zhin.js/layout of an old scaffold as the @zhin.js/console its zhin.js brings', async () => {
    const old = (name: string) => ({
      directory: name, json: { name: `@zhin.js/${name}`, zhin: { protocol: 1, type: 'feature', entry: './index.js', featureApi: '1.0.0' } },
    });
    const root = await project({
      root: {
        name: 'old-bot',
        dependencies: { 'zhin.js': 'workspace:*', '@zhin.js/page': 'workspace:*', '@zhin.js/layout': 'workspace:*', '@test/child': 'workspace:*', '@test/old-child': 'workspace:*' },
        zhin: {
          protocol: 1, type: 'plugin', entry: './plugin.ts',
          features: [{ package: '@zhin.js/page', api: '^1.0.0' }, { package: '@zhin.js/layout', api: '^1.0.0' }],
          plugins: [{ package: '@test/child', instanceKey: 'child' }, { package: '@test/old-child', instanceKey: 'old-child' }],
        },
      },
      features: [old('page'), old('layout'), {
        directory: 'console',
        json: { name: '@zhin.js/console', zhin: { protocol: 1, type: 'feature', featureApi: '1.0.0', providers: { page: { entry: './page.js' }, layout: { entry: './layout.js' } } } },
      }, {
        directory: 'core',
        json: { name: '@zhin.js/core', zhin: { protocol: 1, type: 'plugin', entry: './index.js' } },
      }, {
        directory: 'zhin',
        json: { name: 'zhin.js', dependencies: { '@zhin.js/core': 'workspace:*', '@zhin.js/console': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin', entry: './index.js' } },
      }],
      plugins: [{
        directory: 'child',
        json: { name: '@test/child', peerDependencies: { '@zhin.js/console': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [{ package: '@zhin.js/console', feature: 'page' }] } },
      }, {
        // Published before the merge, and it does not declare zhin.js.
        directory: 'old-child',
        json: { name: '@test/old-child', dependencies: { '@zhin.js/page': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [{ package: '@zhin.js/page' }] } },
      }],
    });
    const graph = await new ProjectGraphService(await NodePackageResolver.create(root)).inspect(root, await application(root));
    expect(graph.root.features.map(item => [item.package.name, item.provider.feature])).toEqual([['@zhin.js/console', 'page'], ['@zhin.js/console', 'layout']]);
    // One provider for the project and a current plugin: no "Conflicting Feature provider".
    expect(new Set(graph.root.children.map(child => child.features[0]!.key))).toEqual(new Set([graph.root.features[0]!.key]));
  });

  it.each([
    ['no zhin manifest', undefined],
    ['no such provider', { protocol: 1, type: 'feature', entry: './index.js' }],
  ])('keeps @zhin.js/page when the installed @zhin.js/console has %s', async (_label, zhin) => {
    const root = await project({
      root: {
        name: 'old-bot', dependencies: { '@zhin.js/page': '*', '@zhin.js/console': '*' },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [{ package: '@zhin.js/page' }] },
      },
    });
    await writeJson(join(root, 'node_modules/@zhin.js/page/package.json'), { name: '@zhin.js/page', zhin: { protocol: 1, type: 'feature', entry: './index.js' } });
    await writeJson(join(root, 'node_modules/@zhin.js/console/package.json'), { name: '@zhin.js/console', version: '3.1.0', ...(zhin ? { zhin } : {}) });
    const graph = await new ProjectGraphService(await NodePackageResolver.create(root)).inspect(root, await application(root));
    expect(graph.root.features.map(item => item.package.name)).toEqual(['@zhin.js/page']);
  });

  it('omits a disabled root child from the logical tree before module setup', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: {'@test/child': 'workspace:*'},
        zhin: {
          protocol: 1, type: 'plugin', entry: './plugin.ts',
          plugins: [{package: '@test/child', instanceKey: 'child'}],
        },
      },
      plugins: [{
        directory: 'child',
        json: {name: '@test/child', zhin: {protocol: 1, type: 'plugin', entry: './plugin.ts'}},
      }],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, { ...await application(root), disable_plugins: ['child'] });
    expect(graph.root.children).toEqual([]);
    // Physical workspace discovery remains complete for package tooling, while
    // the logical runtime tree no longer mounts or sets up the disabled child.
    expect(graph.buildOrder.map((pkg) => pkg.name)).toEqual(['@test/child', '@test/root']);
  });

  it('resolves explicit local instances without expanding package-owned children', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: { '@test/command': 'workspace:*' },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@test/command' }],
          plugins: [{ package: './plugins/greeter', instanceKey: 'greeter' }],
        },
      },
      features: [{
        directory: 'command',
        json: {
          name: '@test/command',
          zhin: { protocol: 1, type: 'feature', entry: './index.ts' },
        },
      }],
      plugins: [{
        directory: 'greeter',
        json: {
          name: 'greeter',
          zhin: {
            protocol: 1,
            type: 'plugin',
            entry: './plugin.ts',
            plugins: [{ package: './plugins/nested', instanceKey: 'nested' }],
          },
        },
      }],
    });
    // greeter 的嵌套本地子插件
    await writeJson(join(root, 'plugins/greeter/plugins/nested/package.json'), {
      name: 'nested',
      zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
    });

    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    const greeter = graph.root.children.find((child) => child.instanceKey === 'greeter');
    expect(greeter?.id).toBe('root/greeter');
    // 顶层 plugins/ 下的包已被 workspace 扫描登记，source 为 workspace；
    // 更深一层（不在扫描面内）的 ./ 引用才是 local
    expect(greeter?.children).toEqual([]); // A package's historical children never create hidden instances.
  });

  it('rejects local plugin paths that escape the package root', () => {
    expect(() => parsePackageJson({
      name: '@test/root',
      zhin: {
        protocol: 1,
        type: 'plugin',
        entry: './plugin.ts',
        plugins: [{ package: '../outside', instanceKey: 'outside' }],
      },
    }, 'pkg')).toThrow(ManifestValidationError);
  });

  it('rejects a manifest reference that is not a package dependency', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          plugins: [{ package: '@test/child', instanceKey: 'child' }],
        },
      },
      plugins: [{
        directory: 'child',
        json: {
          name: '@test/child',
          zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
        },
      }],
    });
    const resolver = await NodePackageResolver.create(root);

    await expect(new ProjectGraphService(resolver).inspect(root, await application(root))).rejects.toBeInstanceOf(
      PackageResolutionError,
    );
  });

  it('rejects nested workspace roots', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
      },
      plugins: [{
        directory: 'child',
        json: {
          name: '@test/child',
          zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
        },
      }],
    });
    await writeFile(join(root, 'plugins/child/pnpm-workspace.yaml'), 'packages: []\n');

    await expect(NodePackageResolver.create(root)).rejects.toThrow('Nested workspace');
  });

  it('reports all scalar manifest validation errors together', () => {
    expect(() => parsePackageJson({
      name: '@test/root',
      private: 'yes',
      dependencies: { child: 1 },
      zhin: { protocol: 2, type: 'plugin', entry: '../plugin.ts' },
    }, '/project/package.json')).toThrow(ManifestValidationError);

    try {
      parsePackageJson({
        name: '@test/root',
        private: 'yes',
        dependencies: { child: 1 },
        zhin: { protocol: 2, type: 'plugin', entry: '../plugin.ts' },
      }, '/project/package.json');
    } catch (error) {
      expect((error as ManifestValidationError).issues).toHaveLength(4);
    }
  });

  it('rejects package references that could escape node_modules resolution', () => {
    expect(() => parsePackageJson({
      name: '@test/root',
      dependencies: { '../outside': '1.0.0' },
      zhin: {
        protocol: 1,
        type: 'plugin',
        entry: './plugin.ts',
        plugins: [{ package: '../outside', instanceKey: 'outside' }],
      },
    }, '/project/package.json')).toThrow(ManifestValidationError);
  });

  it('rejects incompatible engine ranges before runtime module loading', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', engine: '^2.0.0' },
      },
    });
    const resolver = await NodePackageResolver.create(root);

    await expect(new ProjectGraphService(resolver).inspect(root, await application(root)))
      .rejects.toMatchObject({
        name: 'PackageContractError',
        contract: 'engine',
        packageName: '@test/root',
      } satisfies Partial<PackageContractError>);
  });

  it('inherits features from @zhin.js/core when Root depends on it directly', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: {
          '@zhin.js/core': 'workspace:*',
        },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
      },
      features: [
        {
          directory: 'core',
          json: {
            name: '@zhin.js/core',
            dependencies: {
              '@zhin.js/adapter': 'workspace:*',
              '@zhin.js/command': 'workspace:*',
              '@zhin.js/component': 'workspace:*',
              '@zhin.js/middleware': 'workspace:*',
            },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [
                { package: '@zhin.js/adapter', api: '^1.0.0' },
                { package: '@zhin.js/command', api: '^1.0.0' },
                { package: '@zhin.js/component', api: '^1.0.0' },
                { package: '@zhin.js/middleware', api: '^1.0.0' },
              ],
            },
          },
        },
        {
          directory: 'adapter',
          json: {
            name: '@zhin.js/adapter',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'command',
          json: {
            name: '@zhin.js/command',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'component',
          json: {
            name: '@zhin.js/component',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'middleware',
          json: {
            name: '@zhin.js/middleware',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
      ],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    expect(graph.root.features.map((item) => item.package.name).sort()).toEqual([
      '@zhin.js/adapter',
      '@zhin.js/command',
      '@zhin.js/component',
      '@zhin.js/middleware',
    ]);
  });

  it('inherits @zhin.js/core features via the zhin.js facade dependency', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: {
          'zhin.js': 'workspace:*',
        },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
      },
      features: [
        {
          directory: 'zhin-js',
          json: {
            name: 'zhin.js',
            dependencies: {
              '@zhin.js/core': 'workspace:*',
            },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [],
            },
          },
        },
        {
          directory: 'core',
          json: {
            name: '@zhin.js/core',
            dependencies: {
              '@zhin.js/adapter': 'workspace:*',
              '@zhin.js/command': 'workspace:*',
              '@zhin.js/component': 'workspace:*',
            },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [
                { package: '@zhin.js/adapter', api: '^1.0.0' },
                { package: '@zhin.js/command', api: '^1.0.0' },
                { package: '@zhin.js/component', api: '^1.0.0' },
              ],
            },
          },
        },
        {
          directory: 'adapter',
          json: {
            name: '@zhin.js/adapter',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'command',
          json: {
            name: '@zhin.js/command',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'component',
          json: {
            name: '@zhin.js/component',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
      ],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    expect(graph.root.features.map((item) => item.package.name).sort()).toEqual([
      '@zhin.js/adapter',
      '@zhin.js/command',
      '@zhin.js/component',
    ]);
  });

  it('skips platform feature inheritance when platformFeatures is false', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: { '@zhin.js/core': 'workspace:*' },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          platformFeatures: false,
        },
      },
      features: [{
        directory: 'core',
        json: {
          name: '@zhin.js/core',
          dependencies: { '@zhin.js/command': 'workspace:*' },
          zhin: {
            protocol: 1,
            type: 'plugin',
            entry: './index.ts',
            features: [{ package: '@zhin.js/command', api: '^1.0.0' }],
          },
        },
      }, {
        directory: 'command',
        json: {
          name: '@zhin.js/command',
          zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
        },
      }],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));
    expect(graph.root.features).toEqual([]);
  });

  it('lets an explicit Feature dependency override the @zhin.js/core carrier location', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: {
          '@zhin.js/core': 'workspace:*',
          '@zhin.js/command': 'workspace:*',
        },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@zhin.js/command', api: '^1.0.0' }],
        },
      },
      features: [
        {
          directory: 'core',
          json: {
            name: '@zhin.js/core',
            dependencies: {
              '@zhin.js/adapter': 'workspace:*',
              '@zhin.js/command': 'workspace:*',
            },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [
                { package: '@zhin.js/adapter', api: '^1.0.0' },
                { package: '@zhin.js/command', api: '^1.0.0' },
              ],
            },
          },
        },
        {
          directory: 'adapter',
          json: {
            name: '@zhin.js/adapter',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'command',
          json: {
            name: '@zhin.js/command',
            zhin: {
              protocol: 1,
              type: 'feature',
              entry: './index.ts',
              featureApi: '1.0.0',
            },
          },
        },
      ],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    const command = graph.root.features.find((item) => item.package.name === '@zhin.js/command');
    expect(command?.package.root).toBe(await realpathResolved(join(root, 'packages/command')));
    expect(graph.root.features.map((item) => item.package.name).sort()).toEqual([
      '@zhin.js/adapter',
      '@zhin.js/command',
    ]);
  });

  it('does not instantiate undeclared child plugins from the zhin.js facade', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: { 'zhin.js': 'workspace:*' },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
      },
      features: [
        {
          directory: 'zhin-js',
          json: {
            name: 'zhin.js',
            dependencies: {
              '@zhin.js/core': 'workspace:*',
              '@test/plugin-router': 'workspace:*',
              '@test/plugin-host': 'workspace:*',
            },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [],
              plugins: [
                { package: '@test/plugin-router', instanceKey: 'router' },
                { package: '@test/plugin-host', instanceKey: 'host' },
              ],
            },
          },
        },
        {
          directory: 'core',
          json: {
            name: '@zhin.js/core',
            dependencies: { '@zhin.js/command': 'workspace:*' },
            zhin: {
              protocol: 1,
              type: 'plugin',
              entry: './index.ts',
              features: [{ package: '@zhin.js/command', api: '^1.0.0' }],
            },
          },
        },
        {
          directory: 'command',
          json: {
            name: '@zhin.js/command',
            zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' },
          },
        },
        {
          directory: 'plugin-router',
          json: {
            name: '@test/plugin-router',
            zhin: { protocol: 1, type: 'plugin', entry: './index.ts' },
          },
        },
        {
          directory: 'plugin-host',
          json: {
            name: '@test/plugin-host',
            zhin: { protocol: 1, type: 'plugin', entry: './index.ts' },
          },
        },
      ],
    });
    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));

    expect(graph.root.children).toEqual([]);
    expect(graph.root.features.map((item) => item.package.name)).toEqual(['@zhin.js/command']);
  });

  it('validates Feature API requirements against provider manifests', async () => {
    const compatible = await project({
      root: {
        name: '@test/root',
        dependencies: { '@test/command': 'workspace:*' },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@test/command', api: '^1.2.0' }],
        },
      },
      features: [{
        directory: 'command',
        json: {
          name: '@test/command',
          zhin: {
            protocol: 1,
            type: 'feature',
            entry: './index.ts',
            featureApi: '1.4.0',
          },
        },
      }],
    });
    const compatibleResolver = await NodePackageResolver.create(compatible);
    await expect(new ProjectGraphService(compatibleResolver).inspect(compatible, await application(compatible))).resolves
      .toEqual(expect.objectContaining({ root: expect.any(Object) }));

    const incompatible = await project({
      root: {
        name: '@test/root',
        dependencies: { '@test/command': 'workspace:*' },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@test/command', api: '^2.0.0' }],
        },
      },
      features: [{
        directory: 'command',
        json: {
          name: '@test/command',
          zhin: {
            protocol: 1,
            type: 'feature',
            entry: './index.ts',
            featureApi: '1.4.0',
          },
        },
      }],
    });
    const incompatibleResolver = await NodePackageResolver.create(incompatible);
    await expect(new ProjectGraphService(incompatibleResolver).inspect(incompatible, await application(incompatible)))
      .rejects.toThrow('@test/root requires ^2.0.0, provider declares 1.4.0');
  });

  it('resolves several named Feature providers of one package as separate requirements', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: { '@test/bundle': 'workspace:*', '@test/host': 'workspace:*' },
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [
            { package: '@test/bundle', feature: 'schedule', api: '^1.0.0' },
            { package: '@test/bundle', feature: 'page' },
            { package: '@test/host', feature: 'tool' },
          ],
        },
      },
      features: [{
        directory: 'bundle',
        json: {
          name: '@test/bundle',
          zhin: {
            protocol: 1,
            type: 'feature',
            featureApi: '1.2.0',
            providers: {
              schedule: { entry: './schedule.ts' },
              page: { entry: './page.ts', featureApi: '2.0.0' },
            },
          },
        },
      }, {
        // A Plugin package may ship named providers next to its own entry.
        directory: 'host',
        json: {
          name: '@test/host',
          zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', providers: { tool: { entry: './tool.ts', featureApi: '1.0.0' } } },
        },
      }],
    });

    const resolver = await NodePackageResolver.create(root);
    const graph = await new ProjectGraphService(resolver).inspect(root, await application(root));
    const bundleRoot = await realpathResolved(join(root, 'packages', 'bundle'));
    const hostRoot = await realpathResolved(join(root, 'packages', 'host'));
    expect(graph.root.features.map((item) => [item.key, item.provider.entry, item.provider.featureApi])).toEqual([
      [`${bundleRoot}#schedule`, './schedule.ts', '1.2.0'],
      [`${bundleRoot}#page`, './page.ts', '2.0.0'],
      [`${hostRoot}#tool`, './tool.ts', '1.0.0'],
    ]);
  });

  it('rejects an unknown provider name, a bare reference to a provider-only package and duplicates', async () => {
    const make = (features: unknown[]) => project({
      root: {
        name: '@test/root',
        dependencies: { '@test/bundle': 'workspace:*' },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features },
      },
      features: [{
        directory: 'bundle',
        json: {
          name: '@test/bundle',
          zhin: { protocol: 1, type: 'feature', providers: { schedule: { entry: './schedule.ts' } } },
        },
      }],
    });
    const inspect = async (root: string) => new ProjectGraphService(await NodePackageResolver.create(root))
      .inspect(root, await application(root));

    const unknown = await make([{ package: '@test/bundle', feature: 'page' }]);
    await expect(inspect(unknown)).rejects.toThrow('@test/bundle has no Feature provider "page" (zhin.providers)');
    const bare = await make([{ package: '@test/bundle' }]);
    await expect(inspect(bare)).rejects.toThrow('reference one of its providers (schedule) with "feature"');
    const duplicate = await make([{ package: '@test/bundle', feature: 'schedule' }, { package: '@test/bundle', feature: 'schedule' }]);
    await expect(inspect(duplicate)).rejects.toThrow('Duplicate Feature requirement @test/bundle#schedule in @test/root');
  });

  it('lets a package reference its own named provider without declaring itself', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        zhin: {
          protocol: 1,
          type: 'plugin',
          entry: './plugin.ts',
          features: [{ package: '@test/root', feature: 'schedule' }],
          providers: { schedule: { entry: './schedule.ts' } },
        },
      },
    });
    const graph = await new ProjectGraphService(await NodePackageResolver.create(root)).inspect(root, await application(root));
    expect(graph.root.features.map((item) => item.key)).toEqual([`${await realpathResolved(root)}#schedule`]);
  });

  it('resolves the platform carrier\'s references to its own named providers for a Root that depends only on zhin.js', async () => {
    const root = await project({
      root: { name: '@test/root', dependencies: { 'zhin.js': 'workspace:*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' } },
      features: [{
        directory: 'zhin-js',
        json: {
          name: 'zhin.js',
          dependencies: { '@zhin.js/core': 'workspace:*' },
          zhin: { protocol: 1, type: 'plugin', entry: './index.ts', features: [] },
        },
      }, {
        directory: 'core',
        json: {
          name: '@zhin.js/core',
          zhin: {
            protocol: 1,
            type: 'plugin',
            entry: './index.ts',
            features: [{ package: '@zhin.js/core', feature: 'schedule', api: '^1.0.0' }],
            providers: { schedule: { entry: './schedule.ts', featureApi: '1.0.0' } },
          },
        },
      }],
    });
    const graph = await new ProjectGraphService(await NodePackageResolver.create(root)).inspect(root, await application(root));
    const coreRoot = await realpathResolved(join(root, 'packages', 'core'));
    expect(graph.root.features.map((item) => item.key)).toEqual([`${coreRoot}#schedule`]);
  });

  it('does not read provider names from the object prototype', async () => {
    const root = await project({
      root: {
        name: '@test/root',
        dependencies: { '@test/bundle': 'workspace:*' },
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [{ package: '@test/bundle', feature: 'constructor' }] },
      },
      features: [{
        directory: 'bundle',
        json: { name: '@test/bundle', zhin: { protocol: 1, type: 'feature', providers: { schedule: { entry: './schedule.ts' } } } },
      }],
    });
    await expect(new ProjectGraphService(await NodePackageResolver.create(root)).inspect(root, await application(root)))
      .rejects.toThrow('@test/bundle has no Feature provider "constructor" (zhin.providers)');
  });

  it('validates zhin.providers and reference feature names', () => {
    const parse = (zhin: unknown) => () => parsePackageJson({ name: '@test/x', zhin }, 'package.json');
    expect(parse({ protocol: 1, type: 'feature', providers: { Bad: { entry: './a.ts' } } }))
      .toThrow('package.json#zhin.providers.Bad is not a valid Feature provider name');
    expect(parse({ protocol: 1, type: 'feature', providers: {} }))
      .toThrow('package.json#zhin.providers must name at least one Feature provider');
    expect(parse({ protocol: 1, type: 'plugin', entry: './p.ts', features: [{ package: '@test/y', feature: 'X' }] }))
      .toThrow('package.json#zhin.features[0].feature is not a valid Feature provider name');
  });
});

interface ProjectInput {
  readonly root: unknown;
  readonly features?: readonly { directory: string; json: unknown }[];
  readonly plugins?: readonly { directory: string; json: unknown }[];
}

async function project(input: ProjectInput): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'zhin-runtime-'));
  temporary.push(root);
  const pkg = structuredClone(input.root) as { zhin: { plugins?: { instanceKey: string; package: string }[] } };
  await writeJson(join(root, 'zhin.config.json'), { configVersion: 2, plugins: Object.fromEntries((pkg.zhin.plugins ?? []).map(item => [item.instanceKey, item.package])) });
  pkg.zhin.plugins = [];
  await writeJson(join(root, 'package.json'), pkg);
  for (const feature of input.features ?? []) {
    await writeJson(join(root, 'packages', feature.directory, 'package.json'), feature.json);
  }
  for (const plugin of input.plugins ?? []) {
    await writeJson(join(root, 'plugins', plugin.directory, 'package.json'), plugin.json);
  }
  return root;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function application(root: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(root, 'zhin.config.json'), 'utf8'));
}

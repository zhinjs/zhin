import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  installBunModuleHooks,
  tagLocalImportSpecifiers,
  type BunModuleHookRuntime,
} from '../src/bun-module-hooks.js';

const execFileAsync = promisify(execFile);
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'zhin-bun-hooks-')));
  temporary.push(directory);
  return directory;
}

/**
 * The `bun` executable (`ZHIN_TEST_BUN` or `bun` on PATH) when it is Bun 1.5 or later (the first
 * release with `node:sqlite`), or `undefined`: the real-Bun scenario is skipped then.
 */
function bunExecutable(): string | undefined {
  const executable = process.env.ZHIN_TEST_BUN || 'bun';
  try {
    const version = execFileSync(executable, ['--version'], { encoding: 'utf8' }).trim();
    const [major = 0, minor = 0] = version.split('.').map(Number);
    return major > 1 || (major === 1 && minor >= 5) ? executable : undefined;
  } catch {
    return undefined;
  }
}

type OnLoad = (args: { path: string }) => { contents: string; loader: string } | undefined;
type OnResolve = (args: { path: string; importer: string }) => { path: string } | undefined;

/** A stand-in for the Bun global that records the plugin callbacks. */
function fakeBun(resolveSync: (specifier: string, parent: string) => string = () => {
  throw new Error('unresolvable');
}) {
  const hooks: { onLoad?: OnLoad; onResolve?: OnResolve; filters: RegExp[] } = { filters: [] };
  const bun = {
    plugin(plugin: { setup(build: unknown): void }) {
      plugin.setup({
        onLoad(options: { filter: RegExp }, callback: OnLoad) {
          hooks.filters.push(options.filter);
          hooks.onLoad = callback;
        },
        onResolve(options: { filter: RegExp }, callback: OnResolve) {
          hooks.filters.push(options.filter);
          hooks.onResolve = callback;
        },
      });
    },
    resolveSync,
    Transpiler: class {
      scanImports(source: string) {
        return [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)].map((match) => ({ path: match[1]! }));
      }
    },
  } as unknown as BunModuleHookRuntime;
  return { bun, hooks };
}

describe('tagLocalImportSpecifiers', () => {
  it('tags local static, re-export, side-effect and dynamic imports, not package or # imports', () => {
    const source = [
      "import { a } from './a.js';",
      "export * from \"../b.js\";",
      "import './side.js';",
      "const c = await import('./c.js');",
      "import { d } from 'pkg/d';",
      "import { e } from '#e';",
      "const text = './a.js';",
    ].join('\n');
    const tagged = tagLocalImportSpecifiers(source, ['./a.js', '../b.js', './side.js', './c.js', 'pkg/d', '#e'], '7');
    expect(tagged).toBe([
      "import { a } from './a.js?zhin-generation=7';",
      "export * from \"../b.js?zhin-generation=7\";",
      "import './side.js?zhin-generation=7';",
      "const c = await import('./c.js?zhin-generation=7');",
      "import { d } from 'pkg/d';",
      "import { e } from '#e';",
      // A string that is not an import specifier keeps its text.
      "const text = './a.js';",
    ].join('\n'));
  });

  it('keeps an existing query and does not tag a specifier twice', () => {
    expect(tagLocalImportSpecifiers("import x from './x.js?raw';", ['./x.js?raw'], '3'))
      .toBe("import x from './x.js?raw&zhin-generation=3';");
    expect(tagLocalImportSpecifiers("import x from './x.js?zhin-generation=2';", ['./x.js?zhin-generation=2'], '3'))
      .toBe("import x from './x.js?zhin-generation=2';");
  });
});

describe('installBunModuleHooks', () => {
  it('rewrites the local imports of a module loaded at a revision and leaves other modules to Bun', async () => {
    const root = await fixture();
    const file = join(root, 'entry.ts');
    await writeFile(file, "import { helper } from './helper.js';\nimport { other } from 'pkg';\nexport default helper + other;\n");
    const { bun, hooks } = fakeBun();
    installBunModuleHooks(bun, {
      hasPackageFileRevisions: () => false,
      packageFileRevision: () => undefined,
      transpileJsx: () => undefined,
    });

    expect(hooks.onLoad?.({ path: file })).toBeUndefined();
    expect(hooks.onLoad?.({ path: `${file}?zhin-generation=4` })).toEqual({
      contents: "import { helper } from './helper.js?zhin-generation=4';\nimport { other } from 'pkg';\nexport default helper + other;\n",
      loader: 'ts',
    });
  });

  it('transpiles local JSX with the shared transpiler, but not JSX inside node_modules', async () => {
    const root = await fixture();
    const component = join(root, 'components/card/index.tsx');
    const dependency = join(root, 'node_modules/lib/index.tsx');
    await mkdir(join(root, 'components/card'), { recursive: true });
    await mkdir(join(root, 'node_modules/lib'), { recursive: true });
    await writeFile(component, "import { x } from './x.js';\nexport default () => <b>{x}</b>;\n");
    await writeFile(dependency, 'export default () => <i />;\n');
    const transpiled: string[] = [];
    const { bun, hooks } = fakeBun();
    installBunModuleHooks(bun, {
      hasPackageFileRevisions: () => false,
      packageFileRevision: () => undefined,
      transpileJsx: (filePath, source, loader) => {
        transpiled.push(`${filePath}:${loader}`);
        return source.replace('<b>{x}</b>', 'jsx("b", { children: x })');
      },
    });

    expect(hooks.onLoad?.({ path: component })).toEqual({
      contents: "import { x } from './x.js';\nexport default () => jsx(\"b\", { children: x });\n",
      loader: 'js',
    });
    expect(hooks.onLoad?.({ path: `${component}?zhin-generation=2` })?.contents)
      .toContain("from './x.js?zhin-generation=2'");
    expect(hooks.onLoad?.({ path: dependency })).toBeUndefined();
    expect(transpiled).toEqual([`${component}:tsx`, `${component}:tsx`]);
  });

  it('loads a package-name import at the revision its module runtime published', () => {
    const root = '/project';
    const revisions = new Map([[pathToFileURL('/project/plugins/weather/src/wttr.ts').href, '5']]);
    const resolved: string[] = [];
    const { bun, hooks } = fakeBun((specifier, parent) => {
      resolved.push(`${specifier}@${parent}`);
      return specifier === '@test/weather/wttr' ? '/project/plugins/weather/src/wttr.ts' : '/project/node_modules/other/index.js';
    });
    let hasRevisions = false;
    installBunModuleHooks(bun, {
      hasPackageFileRevisions: () => hasRevisions,
      packageFileRevision: (url) => revisions.get(url),
      transpileJsx: () => undefined,
    });
    const importer = `${root}/tools/lookup/index.ts?zhin-generation=5`;

    // Nothing published yet: no resolution work at all.
    expect(hooks.onResolve?.({ path: '@test/weather/wttr', importer })).toBeUndefined();
    expect(resolved).toEqual([]);

    hasRevisions = true;
    expect(hooks.onResolve?.({ path: '@test/weather/wttr', importer }))
      .toEqual({ path: '/project/plugins/weather/src/wttr.ts?zhin-generation=5' });
    expect(hooks.onResolve?.({ path: 'other', importer })).toBeUndefined();
    expect(resolved).toEqual(['@test/weather/wttr@/project/tools/lookup', 'other@/project/tools/lookup']);
  });

  it('registers the package-name hook only for bare specifiers', () => {
    const { bun, hooks } = fakeBun();
    installBunModuleHooks(bun, {
      hasPackageFileRevisions: () => false,
      packageFileRevision: () => undefined,
      transpileJsx: () => undefined,
    });
    const resolveFilter = hooks.filters[1]!;
    expect(['pkg', '@scope/pkg/sub'].every((specifier) => resolveFilter.test(specifier))).toBe(true);
    expect(['./a.js', '../a.js', '/abs.js', '#internal', 'node:fs', 'bun:sqlite', 'file:///a.js']
      .some((specifier) => resolveFilter.test(specifier))).toBe(false);
  });
});

const bun = bunExecutable();

describe.skipIf(!bun)('on a real Bun process', () => {
  it('reloads a package-name import of a mounted workspace Plugin with its importer (#1250)', async () => {
    const root = await fixture();
    const runtimeEntry = new URL('../src/index.ts', import.meta.url).href;
    const scenario = join(root, 'cross-package-scenario.mjs');
    await writeFile(scenario, `
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NativeDevelopmentModuleRuntime } from ${JSON.stringify(runtimeEntry)};
const root = ${JSON.stringify(root)};
const weather = join(root, 'plugins/weather');
const shared = join(root, 'packages/shared');
const wttr = join(weather, 'src/wttr.ts');
const helper = join(root, 'tools/lookup/helper.ts');
const entry = join(root, 'tools/lookup/index.ts');
for (const directory of [join(weather, 'src'), shared, join(root, 'tools/lookup'), join(root, 'node_modules/@test')]) {
  await mkdir(directory, { recursive: true });
}
await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
await writeFile(join(weather, 'package.json'), JSON.stringify({ name: '@test/weather', type: 'module', exports: { './wttr': './src/wttr.ts' } }));
await writeFile(join(shared, 'package.json'), JSON.stringify({ name: '@test/shared', type: 'module', exports: { './value': './value.ts' } }));
await symlink(weather, join(root, 'node_modules/@test/weather'), 'dir');
await symlink(shared, join(root, 'node_modules/@test/shared'), 'dir');
await writeFile(wttr, "export const forecast = 'v1';\\n");
await writeFile(join(shared, 'value.ts'), "export const value = 's1';\\n");
await writeFile(helper, "export const suffix = 'h1';\\n");
await writeFile(entry, "import { forecast } from '@test/weather/wttr';\\nimport { value } from '@test/shared/value';\\nimport { suffix } from './helper.js';\\nexport default forecast + ':' + value + ':' + suffix;\\n");
const runtime = new NativeDevelopmentModuleRuntime({ projectRoot: root, watch: false, dependencyTracking: 'eager' });
const first = (await runtime.load(entry)).default;
runtime.updateRevisionableRoots?.([weather]);
await writeFile(wttr, "export const forecast = 'v2';\\n");
await runtime.invalidate(wttr);
const second = (await runtime.load(entry)).default;
await writeFile(helper, "export const suffix = 'h2';\\n");
await runtime.invalidate(helper);
const third = (await runtime.load(entry)).default;
await runtime.close();
process.stdout.write(JSON.stringify({ first, second, third }));
process.exit(0);
`);
    const { stdout } = await execFileAsync(bun!, [scenario], { cwd: process.cwd() });
    expect(JSON.parse(stdout)).toEqual({ first: 'v1:s1:h1', second: 'v2:s1:h1', third: 'v2:s1:h2' });
  }, 30_000);
});

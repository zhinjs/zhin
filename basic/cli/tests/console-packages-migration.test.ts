// The edits `zhin migrate` makes for the packages merged into @zhin.js/console.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateConsolePackages } from '../src/plugin-runtime/migrate/console-packages.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function migrate(files: Record<string, unknown>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'console-packages-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const result = migrateConsolePackages(root, { dryRun: false, consoleRange: () => '^3.3.0' });
  return { ...result, read: (file: string) => fs.readFileSync(path.join(root, file), 'utf8'), json: (file = 'package.json') => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) };
}

describe('migrateConsolePackages', () => {
  it('declares the console in production when one of the old packages was', () => {
    const { json } = migrate({ 'package.json': { dependencies: { '@zhin.js/page': '^1.0.0' }, devDependencies: { '@zhin.js/console-contract': '^1.0.0', vitest: '^5.0.0' } } });
    expect(json()).toEqual({ dependencies: { '@zhin.js/console': '^3.3.0' }, devDependencies: { vitest: '^5.0.0' } });
  });

  it('keeps an optional peer optional next to its dev dependency', () => {
    const { json } = migrate({ 'package.json': {
      peerDependencies: { '@zhin.js/page': '^1.0.0' }, peerDependenciesMeta: { '@zhin.js/page': { optional: true } }, devDependencies: { '@zhin.js/page': '^1.0.0' },
    } });
    expect(json()).toEqual({
      peerDependencies: { '@zhin.js/console': '^3.3.0' }, peerDependenciesMeta: { '@zhin.js/console': { optional: true } }, devDependencies: { '@zhin.js/console': '^3.3.0' },
    });
  });

  it('raises a console range from before the merge', () => {
    const { json } = migrate({ 'package.json': { dependencies: { '@zhin.js/console': '3.1.0', '@zhin.js/layout': '^1.0.0' } } });
    expect(json().dependencies).toEqual({ '@zhin.js/console': '^3.3.0' });
  });

  it('declares the console for the rewritten features while an import keeps the old package', () => {
    const { json } = migrate({
      'package.json': { dependencies: { '@zhin.js/page': '^1.0.0' }, zhin: { features: [{ package: '@zhin.js/page' }] } },
      'index.ts': "import { PageIndex } from '@zhin.js/page';\n",
    });
    expect(json().dependencies).toEqual({ '@zhin.js/page': '^1.0.0', '@zhin.js/console': '^3.3.0' });
    expect(json().zhin.features).toEqual([{ package: '@zhin.js/console', feature: 'page' }]);
  });

  it('migrates workspace members and leaves other nested packages to the user', () => {
    const source = "import { definePage } from '@zhin.js/page';\n";
    const manifest = { dependencies: { '@zhin.js/page': '^1.0.0' } };
    const result = migrate({
      'package.json': { name: 'bot' }, 'pnpm-workspace.yaml': "packages:\n  - plugins/*\n",
      'plugins/foo/package.json': manifest, 'plugins/foo/pages/a/index.tsx': source,
      'tools/bar/package.json': manifest, 'tools/bar/index.tsx': source,
    });
    expect(result.read('plugins/foo/pages/a/index.tsx')).toContain("'@zhin.js/console/plugin'");
    expect(result.json('plugins/foo/package.json').dependencies).toEqual({ '@zhin.js/console': '^3.3.0' });
    expect(result.read('tools/bar/index.tsx')).toBe(source);
    expect(result.json('tools/bar/package.json')).toEqual(manifest);
  });

  it('leaves sources alone when their package.json cannot be read, and survives odd features', () => {
    const source = "import { definePage } from '@zhin.js/page';\n";
    const broken = migrate({ 'package.json': '\uFEFF{"dependencies":{"@zhin.js/page":"^1.0.0"}}', 'a.ts': source });
    expect(broken.read('a.ts')).toBe(source);
    expect(migrate({ 'package.json': { devDependencies: { '@zhin.js/page': '^1.0.0' }, zhin: { features: {} } } }).json().devDependencies)
      .toEqual({ '@zhin.js/console': '^3.3.0' });
  });

  it('rewrites module specifiers only', () => {
    const { read } = migrate({
      'package.json': { name: 'bot' },
      'a.ts': "import {\n  definePage,\n} from '@zhin.js/console-contract'; export const old = '@zhin.js/console-contract';\nexport const lazy = () => import('@zhin.js/console-contract');\n",
    });
    expect(read('a.ts')).toBe("import {\n  definePage,\n} from '@zhin.js/console/plugin'; export const old = '@zhin.js/console-contract';\nexport const lazy = () => import('@zhin.js/console/plugin');\n");
  });
});

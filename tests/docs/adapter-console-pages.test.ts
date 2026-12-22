import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const adaptersRoot = path.join(repoRoot, 'plugins/adapters');
/** Experimental adapters whose Console page is explicitly deferred (none left; all official adapters ship Console UI). */
const consoleDeferred = new Set<string>();
/** ADR 0035 comment-reply adapters ship a custom review page (drafts / approve) instead of the shared endpoint page. */
const customCommentReviewPages = new Set(['bilibili', 'juejin']);
/** Dedicated custom TSX workbenches (not pure .ts blueprint pages). */
const customTsxWorkbenches = new Set([
  'sandbox',
  'icqq',
  'github',
  'qq',
  'weixin-ilink',
  'ipad-wechat',
  'dingtalk',
  'wecom',
  'lark',
  'kook',
  'discord',
  'telegram',
  'slack',
  'line',
  'email',
  'napcat',
  'onebot11',
  'onebot12',
  'satori',
  'milky',
  'wechat-mp',
  'bilibili-live',
  'douyin-live',
]);
/** Custom TSX workbenches that must enforce `<adapter>:read` permission gating. */
const permissionGatedCustomWorkbenches = new Set([
  'icqq',
  'github',
  'qq',
  'weixin-ilink',
  'ipad-wechat',
  'dingtalk',
  'wecom',
  'lark',
  'kook',
  'discord',
  'telegram',
  'slack',
  'line',
  'email',
  'napcat',
  'onebot11',
  'onebot12',
  'satori',
  'milky',
  'wechat-mp',
  'bilibili-live',
  'douyin-live',
]);

function adapterDirectories(): string[] {
  return fs.readdirSync(adaptersRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(adaptersRoot, name, 'plugin.ts')))
    .filter((name) => !consoleDeferred.has(name))
    .sort();
}

function pageSource(directory: string): string | undefined {
  for (const candidate of ['pages/index/index.ts', 'pages/index/index.tsx']) {
    const file = path.join(adaptersRoot, directory, candidate);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  return undefined;
}

describe('adapter Console pages', () => {
  it('deferred adapters really ship no Console page or RPC yet', () => {
    for (const directory of consoleDeferred) {
      expect(pageSource(directory), directory).toBeUndefined();
      const plugin = fs.readFileSync(path.join(adaptersRoot, directory, 'plugin.ts'), 'utf8');
      expect(plugin, directory).not.toContain('pluginConsoleRpcToken');
    }
  });

  it('every adapter ships a page and declares the page feature', () => {
    const directories = adapterDirectories();
    expect(directories.length).toBeGreaterThanOrEqual(20);
    for (const directory of directories) {
      const packagePath = path.join(adaptersRoot, directory, 'package.json');
      const manifest = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as {
        files?: string[];
        dependencies?: Record<string, string>;
        zhin?: { features?: { package?: string; feature?: string }[] };
      };
      const source = pageSource(directory);
      expect(source, `${directory} should have pages/index/index.ts(x)`).toBeTypeOf('string');
      expect(source).toContain('definePage');
      expect(source).toContain('@zhin.js/console/plugin');
      expect(manifest.zhin?.features?.some((feature) => feature.package === '@zhin.js/console' && feature.feature === 'page')).toBe(true);
      expect(manifest.dependencies?.['@zhin.js/console']).toBeTypeOf('string');
      expect(manifest.files).toContain('pages');
    }
  });

  it('shared adapter pages are permission-gated and use the shared component', () => {
    for (const directory of adapterDirectories()) {
      if (customTsxWorkbenches.has(directory)) continue;
      expect(
        fs.existsSync(path.join(adaptersRoot, directory, 'pages/index/index.ts')),
        `${directory} should use pure .ts blueprint page (zero .tsx)`,
      ).toBe(true);
      const source = pageSource(directory) ?? '';
      if (customCommentReviewPages.has(directory)) {
        expect(source, directory).toMatch(/\b(?:defineCommentReviewPage|createCommentReviewPage)\b/u);
      } else {
        expect(source, directory).toMatch(/\b(?:defineAdapterPage|createAdapterConsolePage)\b/u);
      }
      expect(source, directory).toMatch(/requiredPermissions:\s*\[\s*['"][a-z0-9-]+:read['"]\s*\]/u);
    }
  });

  it('custom TSX workbench adapters ship pages/index/index.tsx with permission gating', () => {
    for (const directory of permissionGatedCustomWorkbenches) {
      const tsxPath = path.join(adaptersRoot, directory, 'pages/index/index.tsx');
      expect(fs.existsSync(tsxPath), `${directory} should have pages/index/index.tsx`).toBe(true);
      expect(
        fs.existsSync(path.join(adaptersRoot, directory, 'pages/index/index.ts')),
        `${directory} should not have a conflicting pages/index/index.ts`,
      ).toBe(false);
      const source = fs.readFileSync(tsxPath, 'utf8');
      expect(source, directory).toContain('definePage');
      expect(source, directory).toContain('@zhin.js/console/plugin');
      expect(source, directory).toMatch(/export\s+default\s+function\b/u);
      expect(source, directory).toMatch(new RegExp(`requiredPermissions:\\s*\\[\\s*['"]${directory}:read['"]\\s*\\]`, 'u'));
    }
  });

  it('adapter plugins wire the Console RPC token except the fully custom sandbox', () => {
    for (const directory of adapterDirectories()) {
      if (directory === 'sandbox') continue;
      const plugin = fs.readFileSync(path.join(adaptersRoot, directory, 'plugin.ts'), 'utf8');
      expect(plugin, directory).toMatch(/\b(?:pluginConsoleRpcToken|consoleRpc)\b/u);
    }
  });
});

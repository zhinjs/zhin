/**
 * Every official plugin loads: none declares a display field (`displayName`, `displayNameI18n`,
 * `icon`) both in `package.json#zhin.metadata` and in its `definePlugin({ metadata })`. The
 * Plugin Runtime refuses such a plugin when it assembles the scope (`mergePluginMetadata` in
 * packages/im/runtime/src/plugin-scope-assembler.ts), so the instance exits on start and a
 * Console install rolls back (@zhin.js/adapter-ipad-wechat ≤ 0.0.18 did). Unit tests that build
 * the plugin's parts never assemble it, so the conflict has to be checked here.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '../..');
/** The fields `mergePluginMetadata` refuses to take from both places. */
const EXCLUSIVE_FIELDS = ['displayName', 'displayNameI18n', 'icon'] as const;

interface OfficialPlugin {
  readonly packageName: string;
  readonly entry: string;
  readonly manifestMetadata: Readonly<Record<string, unknown>>;
}

async function findPluginsWithEntry(directory: string, depth = 0): Promise<OfficialPlugin[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.some(entry => entry.isFile() && entry.name === 'package.json')) {
    const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')) as {
      name?: string; zhin?: { type?: string; metadata?: Record<string, unknown> };
    };
    if (manifest.zhin?.type === 'plugin' && manifest.name) {
      const hasEntry = entries.some(entry => entry.isFile() && entry.name === 'plugin.ts');
      return hasEntry ? [{ packageName: manifest.name, entry: path.join(directory, 'plugin.ts'), manifestMetadata: manifest.zhin.metadata ?? {} }] : [];
    }
  }
  if (depth >= 3) return [];
  const found: OfficialPlugin[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    if (['lib', 'dist', 'src', 'tests', 'commands'].includes(entry.name)) continue;
    found.push(...await findPluginsWithEntry(path.join(directory, entry.name), depth + 1));
  }
  return found;
}

describe('official plugin metadata', () => {
  it('declares each display field in the manifest or in code, never both', async () => {
    const plugins = (await Promise.all(['plugins', 'examples'].map(root => findPluginsWithEntry(path.join(repoRoot, root))))).flat();
    expect(plugins.length).toBeGreaterThan(10);
    const conflicts: string[] = [];
    for (const plugin of plugins) {
      const declared = EXCLUSIVE_FIELDS.filter(field => plugin.manifestMetadata[field] !== undefined);
      if (!declared.length) continue;
      const module = await import(pathToFileURL(plugin.entry).href) as { default?: { metadata?: Record<string, unknown> } };
      for (const field of declared) {
        if (module.default?.metadata?.[field] !== undefined) conflicts.push(`${plugin.packageName}: metadata.${field}`);
      }
    }
    expect(conflicts).toEqual([]);
  }, 60_000);
});

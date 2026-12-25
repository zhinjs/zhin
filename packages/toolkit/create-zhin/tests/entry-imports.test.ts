import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const staticImports = (source: string) =>
  [...source.matchAll(/^(?:import|export)\s+(?:[^;'"]*?from\s*)?['"]([^'"]+)['"]/gmu)].map((match) => match[1]);

describe('entries that check the Node version', () => {
  // An older Node fails to parse the dependencies, so nothing else may load before the check.
  it('create-zhin loads main.js only after the check', async () => {
    const entry = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(staticImports(entry)).toEqual(['./node-requirement.js']);
    expect(entry.indexOf('assertCreateNodeVersion();')).toBeLessThan(entry.indexOf("await import('./main.js')"));
    expect(entry).toContain('assertCreateNodeVersion();');

    const requirement = await readFile(new URL('../src/node-requirement.ts', import.meta.url), 'utf8');
    expect(staticImports(requirement)).toEqual([]);
  });

  it('zhin loads the CLI only after the check', async () => {
    const entry = await readFile(new URL('../../../../basic/cli/bin/zhin.js', import.meta.url), 'utf8');
    expect(staticImports(entry).every((specifier) => specifier.startsWith('node:'))).toBe(true);
    const check = entry.indexOf('process.versions.node.split');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(entry.indexOf('await import('));
  });
});

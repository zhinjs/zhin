/** cubic #1451: the CI preflight exempts a lockfile specifier only where pnpm would apply the override. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createOverrideMatcher } from '../../scripts/lib/pnpm-override-match.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('pnpm override matcher', () => {
  const isOverridden = createOverrideMatcher({
    'vitest@>=2.1.0 <4.1.12': '4.1.12',
    'hono': '^4.13.16',
    'ws@>=8.0.0 <8.23.0': '^8.23.0',
    'discord.js>undici': '^6.29.1',
    '@scope/pkg@<2.0.0': '2.0.0',
  }, root);

  it('applies a ranged selector only to a manifest specifier that intersects its range', () => {
    expect(isOverridden('vitest', '^4.1.10', '4.1.12')).toBe(true);
    expect(isOverridden('vitest', '^4.1.12', '4.1.12')).toBe(false);
    expect(isOverridden('ws', '^8.21.0', '^8.23.0')).toBe(true);
    expect(isOverridden('@scope/pkg', '^1.5.0', '2.0.0')).toBe(true);
    expect(isOverridden('@scope/pkg', '^2.1.0', '2.0.0')).toBe(false);
  });

  it('applies a bare selector to any specifier, and only with the override value', () => {
    expect(isOverridden('hono', '^4.0.0', '^4.13.16')).toBe(true);
    expect(isOverridden('hono', '^4.0.0', '^4.12.0')).toBe(false);
  });

  it('never applies a parent-scoped selector to an importer specifier', () => {
    expect(isOverridden('undici', '^6.0.0', '^6.29.1')).toBe(false);
  });
});

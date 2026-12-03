import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Which `pnpm.overrides` values pnpm writes into an importer's lockfile specifier, the way pnpm
 * matches them: a selector applies to a direct dependency of that name when it names no range, its
 * range equals the manifest specifier, or the two ranges intersect. Parent-scoped selectors
 * (`parent>child`) only reach transitive dependencies and never rewrite an importer specifier.
 */
export function createOverrideMatcher(overrides, root) {
  // semver is resolved through a workspace package that depends on it (the root has no copy).
  const semver = createRequire(join(root, 'packages/im/runtime/package.json'))('semver');
  const selectors = [];
  for (const [selector, value] of Object.entries(overrides ?? {})) {
    const at = selector.indexOf('@', selector.startsWith('@') ? 1 : 0);
    const name = at === -1 ? selector : selector.slice(0, at);
    if (name.includes('>')) continue;
    selectors.push({ name, range: at === -1 ? undefined : selector.slice(at + 1), value });
  }
  const applies = (range, spec) => range === undefined || range === spec
    || (semver.validRange(spec) !== null && semver.validRange(range) !== null && semver.intersects(range, spec));
  /** True when the lockfile specifier is the override pnpm applies to this manifest specifier. */
  return (dep, manifestSpec, lockSpec) => selectors.some(({ name, range, value }) =>
    name === dep && value === lockSpec && typeof manifestSpec === 'string' && applies(range, manifestSpec));
}

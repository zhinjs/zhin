import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { DATABASE_DIALECT_DEFINITIONS } from '../../packages/toolkit/create-zhin/src/wizard/database-definitions.js';

/** First mysql2 release that escapes safely under NO_BACKSLASH_ESCAPES (GHSA-f763-mv98-7rv9). */
const FIXED = [3, 25, 0] as const;
const root = resolve(import.meta.dirname, '../..');
const manifest = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));

/** Lower bound of an exact version, `^x.y.z` or `>=x.y.z`; any other range form is rejected. */
function lowerBound(range: string): number[] {
  const match = /^(?:\^|>=)?(\d+)\.(\d+)\.(\d+)$/u.exec(range);
  if (!match) throw new Error(`Unsupported mysql2 range: ${range}`);
  return match.slice(1).map(Number);
}

function isPatched(range: string): boolean {
  const bound = lowerBound(range);
  const index = FIXED.findIndex((part, position) => bound[position] !== part);
  return index === -1 || bound[index]! > FIXED[index]!;
}

describe('mysql2 version floor (GHSA-f763-mv98-7rv9)', () => {
  it('separates vulnerable from patched ranges', () => {
    expect(['>=3.9.8', '^3.23.2', '3.24.6'].map(isPatched)).toEqual([false, false, false]);
    expect(['>=3.25.0', '^3.27.0', '4.0.0'].map(isPatched)).toEqual([true, true, true]);
  });

  it('keeps vulnerable versions out of the published peer range and the dev dependency', () => {
    const database = manifest('basic/database/package.json');
    expect(database.peerDependencies.mysql2).toSatisfy(isPatched);
    expect(database.devDependencies.mysql2).toSatisfy(isPatched);
  });

  it('keeps vulnerable versions out of generated projects and Console installs', () => {
    const mysql = DATABASE_DIALECT_DEFINITIONS.find(definition => definition.dialect === 'mysql');
    expect(mysql?.driver?.version).toSatisfy(isPatched);
  });

  it('overrides every vulnerable range and locks only patched versions', () => {
    const lock = parse(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'));
    const expected = { [`mysql2@<${FIXED.join('.')}`]: `>=${FIXED.join('.')}` };
    for (const overrides of [manifest('package.json').pnpm.overrides, lock.overrides]) {
      expect(Object.fromEntries(Object.entries(overrides).filter(([key]) => /^mysql2(?:@|$)/u.test(key)))).toEqual(expected);
    }
    const locked = Object.keys(lock.packages).filter(key => key.startsWith('mysql2@')).map(key => key.slice('mysql2@'.length));
    expect(locked.length).toBeGreaterThan(0);
    for (const version of locked) expect(version).toSatisfy(isPatched);
  });
});

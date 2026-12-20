/**
 * #1250 release-cooldown-invisible: one reading of the project's pnpm release cooldown for the CLI,
 * the scaffold and the Console.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareReleaseVersions,
  isReleaseExcluded,
  parseWorkspaceReleaseSettings,
  pnpmReadsReleaseAge,
  readProjectReleaseCooldown,
} from '../src/release-cooldown-policy.js';

let root: string;
const write = (file: string, text: string) => fs.writeFileSync(path.join(root, file), text);
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-cooldown-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('readProjectReleaseCooldown', () => {
  it('uses pnpm 11 defaults, the workspace setting and its exclusions', () => {
    write('package.json', JSON.stringify({ packageManager: 'pnpm@11.1.0' }));
    expect(readProjectReleaseCooldown(root)).toEqual({ minutes: 1440, source: 'pnpm-default', excludes: [] });
    // A package.json holding `null` reads as empty instead of throwing.
    fs.writeFileSync(path.join(root, 'package.json'), 'null');
    expect(readProjectReleaseCooldown(root, { pnpmMajor: () => 11 })).toEqual({ minutes: 1440, source: 'pnpm-default', excludes: [] });
    write('pnpm-workspace.yaml', "packages:\n  - plugins/*\nminimumReleaseAge: 60 # one hour\nminimumReleaseAgeExclude:\n  - 'zhin.js@1.11.1'\n  - \"@zhin.js/*\"\nallowBuilds:\n  esbuild: true\n");
    expect(readProjectReleaseCooldown(root)).toEqual({ minutes: 60, source: 'pnpm-workspace.yaml', excludes: ['zhin.js@1.11.1', '@zhin.js/*'] });
  });

  it('reads .npmrc and package.json#pnpm only for pnpm 10, asking the local pnpm lazily', () => {
    write('package.json', JSON.stringify({ pnpm: { minimumReleaseAge: 30 } }));
    let asked = 0;
    const pnpm10 = () => { asked += 1; return 10; };
    expect(readProjectReleaseCooldown(root, { pnpmMajor: pnpm10 })).toMatchObject({ minutes: 30, source: 'package.json' });
    write('.npmrc', 'minimum-release-age=120\n');
    expect(readProjectReleaseCooldown(root, { pnpmMajor: pnpm10 })).toMatchObject({ minutes: 120, source: '.npmrc' });
    // pnpm 11 ignores both.
    expect(readProjectReleaseCooldown(root, { pnpmMajor: () => 11 })).toMatchObject({ minutes: 1440, source: 'pnpm-default' });
    // The workspace file decides without asking pnpm.
    asked = 0;
    write('pnpm-workspace.yaml', 'minimumReleaseAge: 0\n');
    expect(readProjectReleaseCooldown(root, { pnpmMajor: pnpm10 })).toMatchObject({ minutes: 0, source: 'pnpm-workspace.yaml' });
    expect(asked).toBe(0);
  });

  it('has no gate for a pnpm that predates minimumReleaseAge, whatever the project sets', () => {
    write('pnpm-workspace.yaml', 'minimumReleaseAge: 60\n');
    write('.npmrc', 'minimum-release-age=120\n');
    write('package.json', JSON.stringify({ packageManager: 'pnpm@9.15.0+sha512.abc' }));
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    write('package.json', JSON.stringify({ packageManager: 'pnpm@10.15.1' }));
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    write('package.json', JSON.stringify({ packageManager: 'pnpm@10.16.0' }));
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    // Unpinned: the local pnpm decides, even when the workspace sets a value.
    write('package.json', JSON.stringify({}));
    expect(readProjectReleaseCooldown(root, { pnpmMajor: () => 9 })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.15.1' })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.16.2' })).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    // A bare major 10 cannot tell 10.15 from 10.16: the setting counts.
    expect(readProjectReleaseCooldown(root, { pnpmMajor: () => 10 })).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    // A partial pin that cannot tell (`pnpm@10`) asks the local pnpm; one that can (`pnpm@9`) decides.
    write('package.json', JSON.stringify({ packageManager: 'pnpm@10' }));
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.15.1' })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.16.2' })).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    // The pin still stands when the local pnpm is unknown (Console, scaffold) or has another major.
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '11.0.0' })).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    write('pnpm-workspace.yaml', 'packages: []\n');
    fs.rmSync(path.join(root, '.npmrc'), { force: true });
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '11.0.0' })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    write('.npmrc', 'minimum-release-age=30\n');
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 30, source: '.npmrc' });
    fs.rmSync(path.join(root, '.npmrc'));
    write('pnpm-workspace.yaml', 'packages: []\nminimumReleaseAge: 60\n');
    write('package.json', JSON.stringify({ packageManager: 'pnpm@9' }));
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.16.2' })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    // A pin without a version (`pnpm@latest`) leaves the decision to the local pnpm.
    write('package.json', JSON.stringify({ packageManager: 'pnpm@latest' }));
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '9.15.0' })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
    expect(readProjectReleaseCooldown(root, { pnpmVersion: () => '10.16.2' })).toMatchObject({ minutes: 60, source: 'pnpm-workspace.yaml' });
    write('package.json', JSON.stringify({}));
    write('pnpm-workspace.yaml', 'packages: []\n');
    expect(readProjectReleaseCooldown(root, { pnpmMajor: () => 9 })).toMatchObject({ minutes: 0, source: 'pnpm-10' });
  });

  it('tells which pnpm versions read minimumReleaseAge', () => {
    expect(pnpmReadsReleaseAge('9.15.0+sha512.abc')).toBe(false);
    expect(pnpmReadsReleaseAge('v10.15.1')).toBe(false);
    expect(pnpmReadsReleaseAge('10.15')).toBe(false);
    expect(pnpmReadsReleaseAge(9)).toBe(false);
    expect(pnpmReadsReleaseAge('10.16.0')).toBe(true);
    expect(pnpmReadsReleaseAge('11')).toBe(true);
    expect(pnpmReadsReleaseAge(10)).toBeUndefined();
    expect(pnpmReadsReleaseAge('latest')).toBeUndefined();
    expect(pnpmReadsReleaseAge(undefined)).toBeUndefined();
  });

  it('has no gate for other package managers', () => {
    write('package.json', JSON.stringify({ packageManager: 'npm@10.9.0' }));
    expect(readProjectReleaseCooldown(root).minutes).toBe(0);
    write('package.json', '{}');
    write('yarn.lock', '');
    expect(readProjectReleaseCooldown(root)).toMatchObject({ minutes: 0, source: 'not-pnpm' });
  });
});

describe('helpers', () => {
  it('parses flow exclusion lists and matches entries', () => {
    expect(parseWorkspaceReleaseSettings("minimumReleaseAgeExclude: ['a', \"@s/b@1.0.0 || 1.0.1\"]\n").excludes).toEqual(['a', '@s/b@1.0.0 || 1.0.1']);
    // A flow list over several lines is read up to its closing bracket.
    expect(parseWorkspaceReleaseSettings('minimumReleaseAgeExclude: [\n  "a",  # first\n  "@s/b@1.0.0"\n]\nminimumReleaseAge: 30\n'))
      .toEqual({ minutes: 30, excludes: ['a', '@s/b@1.0.0'] });
    expect(parseWorkspaceReleaseSettings('minimumReleaseAgeExclude: [ "a",\n  "b" ]\n').excludes).toEqual(['a', 'b']);
    expect(isReleaseExcluded(['@s/b@1.0.0 || 1.0.1'], '@s/b', '1.0.1')).toBe(true);
    expect(isReleaseExcluded(['@zhin.js/*'], '@zhin.js/core', '9.9.9')).toBe(true);
    // Build metadata does not take part in the comparison.
    expect(isReleaseExcluded(['zhin.js@1.0.0+build.1'], 'zhin.js', '1.0.0')).toBe(true);
    expect(isReleaseExcluded(['zhin.js@1.0.0'], 'zhin.js', '1.0.0+build.2')).toBe(true);
    expect(isReleaseExcluded(['zhin.js@1.0.0'], 'zhin.js', '1.0.1')).toBe(false);
    expect(compareReleaseVersions('1.10.0', '1.9.0')).toBe(1);
  });
});

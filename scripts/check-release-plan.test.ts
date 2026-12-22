import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findVersionedReleaseBaseline } from './release-version-coverage.mjs';

const roots: string[] = [];
let templateRoot: string | undefined;

function getTemplateRoot(): string {
  if (templateRoot) return templateRoot;
  const root = mkdtempSync(path.join(tmpdir(), 'zhin-release-gate-template-'));
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Release test');
  write('package.json', JSON.stringify({ name: 'fixture', private: true, workspaces: ['packages/*'] }));
  write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  write('.changeset/version-policy.json', JSON.stringify({ defaultReleaseType: 'patch' }));
  write('.changeset/config.json', JSON.stringify({ baseBranch: 'main' }));
  write('.changeset/fix.md', '---\n"@test/demo": patch\n---\nFix demo.\n');
  write('packages/demo/src/index.ts', 'export const value = 1;\n');
  write('packages/demo/CHANGELOG.md', '# Demo\n\n## 1.1.0\n');
  write('packages/demo/package.json', JSON.stringify({ name: '@test/demo', version: '1.1.0' }));
  mkdirSync(path.join(root, 'scripts'));
  for (const file of ['check-release-plan.mjs', 'release-version-coverage.mjs', 'registry-version-collisions.mjs']) {
    cpSync(new URL(file, import.meta.url), path.join(root, 'scripts', file));
  }
  git('add', '.');
  git('commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  templateRoot = root;
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, {
  recursive: true,
  force: true,
  // Git/OS can briefly retain entries after the child exits (notably on macOS).
  maxRetries: 3,
  retryDelay: 50,
})));

afterAll(() => {
  if (templateRoot) {
    rmSync(templateRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    templateRoot = undefined;
  }
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'zhin-release-gate-test-'));
  roots.push(root);
  cpSync(getTemplateRoot(), root, { recursive: true });
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); };
  const manifest = (version: string) => write('packages/demo/package.json', JSON.stringify({ name: '@test/demo', version }));
  const bump = ({ version = '1.1.1', changelog = true, consume = true } = {}) => {
    manifest(version);
    if (changelog) write('packages/demo/CHANGELOG.md', `# Demo\n\n## ${version}\n\n### Patch Changes\n\nFix demo.\n\n## 1.1.0\n`);
    if (consume) rmSync(path.join(root, '.changeset/fix.md'));
    commit();
  };
  const check = (env = {}) => {
    const result = spawnSync(process.execPath, ['scripts/check-release-plan.mjs'], {
      cwd: root,
      encoding: 'utf8',
      // Fixture packages are not on npm; the registry lookup is covered by registry-version-collisions.test.ts.
      env: { ...process.env, INIT_CWD: path.resolve(import.meta.dirname, '..'), GITHUB_HEAD_REF: '', GITHUB_BASE_REF: '', PR_SCOPE_BASE: '', ZHIN_RELEASE_REGISTRY_CHECK: 'off', ...env },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  return { root, write, git, commit, bump, check };
}

// The publish job runs on Ubuntu; this CLI gate invokes pnpm without a .cmd shell.
describe.skipIf(process.platform === 'win32')('release plan gate across versioning and publication', () => {
  it('accepts a merged patch release before publication creates its tag', () => {
    const repo = fixture();
    repo.git('checkout', '-qb', 'release');
    repo.bump();
    repo.git('checkout', '-q', 'main');
    repo.git('merge', '--no-ff', '-qm', 'Merge release', 'release');
    const result = repo.check();
    expect(result.output).toContain('Release plan check passed');
    expect(result.status).toBe(0);
  });

  it('accepts the same candidate in a version PR', () => {
    const repo = fixture();
    repo.git('checkout', '-qb', 'changeset-release/main');
    repo.bump();
    expect(repo.check({ GITHUB_HEAD_REF: 'changeset-release/main', GITHUB_BASE_REF: 'main' }).status).toBe(0);
  });

  it.each([false, true])('rejects uncovered changes after versioning (version PR: %s)', (versionPr) => {
    const repo = fixture();
    repo.bump();
    repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
    repo.commit();
    const result = repo.check(versionPr ? { GITHUB_HEAD_REF: 'changeset-release/main', GITHUB_BASE_REF: 'main' } : {});
    expect(result.status).toBe(1);
    expect(result.output).toContain('Publishable package changes are missing patch changesets');
  });

  it.each(['1.2.0', '2.0.0'])('rejects non-patch version output %s', (version) => {
    const repo = fixture();
    repo.bump({ version });
    expect(repo.check().status).toBe(1);
  });

  it('rejects an unchanged version output', () => {
    const repo = fixture();
    repo.bump({ version: '1.1.0' });
    expect(repo.check().status).toBe(1);
  });

  it('rejects a missing version changelog', () => {
    const repo = fixture();
    repo.bump({ changelog: false });
    expect(repo.check().status).toBe(1);
  });

  it('rejects an unexplained version bump without consumed changesets', () => {
    const repo = fixture();
    rmSync(path.join(repo.root, '.changeset/fix.md'));
    repo.commit();
    repo.bump({ consume: false });
    expect(repo.check().status).toBe(1);
  });

  it('does not accept a deleted empty changeset as versioning evidence', () => {
    const repo = fixture();
    repo.write('.changeset/fix.md', '---\n---\n');
    repo.commit();
    repo.bump();
    expect(repo.check().status).toBe(1);
  });

  it('does not count YAML comments as patch declarations', () => {
    const repo = fixture();
    repo.write('.changeset/fix.md', '---\n# @test/demo: patch\n---\n');
    repo.commit();
    repo.bump();
    const result = repo.check();
    expect(result.status).toBe(1);
    expect(result.output).toContain('missing current version tags');
  });

  it('rejects an unrelated package bumped in the same version commit', () => {
    const repo = fixture();
    repo.write('packages/other/package.json', JSON.stringify({ name: '@test/other', version: '1.1.0' }));
    repo.write('packages/other/CHANGELOG.md', '# Other\n\n## 1.1.0\n');
    repo.commit();
    repo.write('packages/other/package.json', JSON.stringify({ name: '@test/other', version: '1.1.1' }));
    repo.write('packages/other/CHANGELOG.md', '# Other\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.bump();
    const result = repo.check();
    expect(result.status).toBe(1);
    expect(result.output).toContain('@test/other@1.1.1');
  });

  it('accepts a dependent package bumped by Changesets propagation', () => {
    const repo = fixture();
    repo.write('packages/dependent/package.json', JSON.stringify({
      name: '@test/dependent', version: '1.1.0', dependencies: { '@test/demo': 'workspace:^' },
    }));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.0\n');
    repo.commit();
    repo.write('packages/dependent/package.json', JSON.stringify({
      name: '@test/dependent', version: '1.1.1', dependencies: { '@test/demo': 'workspace:^' },
    }));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.bump();
    const result = repo.check();
    expect(result.status).toBe(0);
    expect(result.output).toContain('2 versioned packages awaiting tags');
  });

  it('traces propagation through a workspace package outside the usual roots', () => {
    const repo = fixture();
    repo.write('package.json', JSON.stringify({
      name: 'fixture', private: true, workspaces: ['packages/*', 'modules/*'],
    }));
    repo.write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n  - modules/*\n');
    repo.write('modules/bridge/package.json', JSON.stringify({
      name: '@test/bridge', version: '1.1.0', dependencies: { '@test/demo': 'workspace:^' },
    }));
    repo.write('modules/bridge/CHANGELOG.md', '# Bridge\n\n## 1.1.0\n');
    repo.write('packages/dependent/package.json', JSON.stringify({
      name: '@test/dependent', version: '1.1.0', dependencies: { '@test/bridge': 'workspace:^' },
    }));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.0\n');
    repo.commit();
    repo.write('modules/bridge/package.json', JSON.stringify({
      name: '@test/bridge', version: '1.1.1', dependencies: { '@test/demo': 'workspace:^' },
    }));
    repo.write('modules/bridge/CHANGELOG.md', '# Bridge\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.write('packages/dependent/package.json', JSON.stringify({
      name: '@test/dependent', version: '1.1.1', dependencies: { '@test/bridge': 'workspace:^' },
    }));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.bump();
    const result = repo.check();
    expect(result.status).toBe(0);
    expect(result.output).toContain('3 versioned packages awaiting tags');
  });

  it.each([true, false])('reads dependency propagation at the version commit (linked then: %s)', (linkedThen) => {
    const repo = fixture();
    const dependent = (linked: boolean, version: string) => JSON.stringify({
      name: '@test/dependent', version,
      dependencies: linked ? { '@test/demo': 'workspace:^' } : {},
    });
    repo.write('packages/dependent/package.json', dependent(linkedThen, '1.1.0'));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.0\n');
    repo.commit();
    repo.write('packages/dependent/package.json', dependent(linkedThen, '1.1.1'));
    repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.bump();
    const versionCommit = repo.git('rev-parse', 'HEAD');
    repo.write('packages/dependent/package.json', dependent(!linkedThen, '1.1.1'));
    repo.commit();
    expect(findVersionedReleaseBaseline({
      root: repo.root, directory: 'packages/dependent', name: '@test/dependent', version: '1.1.1',
    })).toBe(linkedThen ? versionCommit : undefined);
  });

  it('does not accept a changelog heading that existed before versioning', () => {
    const repo = fixture();
    repo.write('packages/demo/CHANGELOG.md', '# Demo\n\n## 1.1.1\n\n## 1.1.0\n');
    repo.commit();
    repo.bump();
    expect(repo.check().status).toBe(1);
  });

  it('ignores test-only changes after versioning', () => {
    const repo = fixture();
    repo.bump();
    repo.write('packages/demo/tests/example.test.ts', 'it("works", () => {});\n');
    repo.commit();
    expect(repo.check().status).toBe(0);
  });

  it('accepts a changeset covering additional edits after versioning', () => {
    const repo = fixture();
    repo.bump();
    repo.write('packages/demo/src/index.ts', 'export const value = 4;\n');
    repo.write('.changeset/next.md', '---\n"@test/demo": patch\n---\nNext fix.\n');
    repo.commit();
    const result = repo.check();
    expect(result.output).toContain('1 pending patch releases');
    expect(result.status).toBe(0);
  });

  it('still checks changes after an existing publication tag', () => {
    const repo = fixture();
    repo.bump();
    repo.git('tag', '@test/demo@1.1.1');
    repo.write('packages/demo/src/index.ts', 'export const value = 3;\n');
    repo.commit();
    expect(repo.check().status).toBe(1);
  });

  describe('approved minor releases (.changeset/version-policy.json)', () => {
    const approve = (repo: ReturnType<typeof fixture>, approvals: unknown) => {
      repo.write('.changeset/version-policy.json', JSON.stringify({ defaultReleaseType: 'patch', approvedNonPatchReleases: approvals }));
    };
    const demoMinor = [{ package: '@test/demo', type: 'minor', version: '1.2.0', reason: '破坏性变更' }];
    const declareDemoMinor = (repo: ReturnType<typeof fixture>) => {
      repo.write('.changeset/fix.md', '---\n"@test/demo": minor\n---\nBreaking demo.\n');
    };

    it('accepts a pending minor for an approved package', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.write('.changeset/fix.md', '---\n"@test/demo": minor\n---\nBreaking demo.\n');
      repo.commit();
      const result = repo.check();
      expect(result.output).toContain('0 pending patch releases, 1 approved minor releases');
      expect(result.status).toBe(0);
    });

    it('rejects a minor declaration for a package that is not approved', () => {
      const repo = fixture();
      approve(repo, [{ package: '@test/other', type: 'minor', version: '1.2.0', reason: '别的包' }]);
      repo.write('.changeset/fix.md', '---\n"@test/demo": minor\n---\nBreaking demo.\n');
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('fix.md: @test/demo (minor)');
    });

    it('rejects any major declaration, approved list or not', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.write('.changeset/fix.md', '---\n"@test/demo": major\n---\nBreaking demo.\n');
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('fix.md: @test/demo (major)');
    });

    it.each([
      [[{ package: '@test/demo', type: 'major', version: '1.2.0', reason: 'x' }], 'type must be "minor"'],
      [[{ package: '@test/demo', type: 'minor', version: '1.2.0' }], 'reason must explain'],
      [[...demoMinor, ...demoMinor], 'listed twice'],
      [[{ package: '@test/demo', type: 'minor', version: '1.2.0', reason: 'x' }, { package: '@test/demo', type: 'minor', version: '1.3.0', reason: 'y' }], 'listed twice'],
      [[{ package: '', type: 'minor', version: '1.2.0', reason: 'x' }], 'package must be a package name'],
      [[{ package: '@test/demo', type: 'minor', reason: 'x' }], 'version is required'],
      [[{ package: '@test/demo', type: 'minor', version: '1.2.1', reason: 'x' }], 'version must be a minor release version X.Y.0'],
      [[{ package: '@test/demo', type: 'minor', version: '2.0.0', reason: 'x' }], 'version must be a minor release version X.Y.0'],
      [[{ package: '@test/demo', type: 'minor', version: '1.2', reason: 'x' }], 'version must be a minor release version X.Y.0'],
      [[{ package: '@test/demo', type: 'minor', version: '1.2.0-beta.0', reason: 'x' }], 'version must be a minor release version X.Y.0'],
      [[{ package: '@test/demo', type: 'minor', version: 1.2, reason: 'x' }], 'version must be a minor release version X.Y.0'],
      [[{ ...demoMinor[0], approvedBy: 'owner' }], 'has unknown key approvedBy'],
    ])('rejects an invalid approval list %#', (approvals, message) => {
      const repo = fixture();
      approve(repo, approvals);
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain(message);
    });

    it('rejects a computed major for a dependent even when the minor itself is approved', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      // Without onlyUpdatePeerDependentsWhenOutOfRange, Changesets bumps peer dependents of a minor to major.
      repo.write('packages/peer/package.json', JSON.stringify({
        name: '@test/peer', version: '1.1.0', peerDependencies: { '@test/demo': 'workspace:^' },
      }));
      repo.write('packages/peer/CHANGELOG.md', '# Peer\n\n## 1.1.0\n');
      repo.write('.changeset/fix.md', '---\n"@test/demo": minor\n---\nBreaking demo.\n');
      repo.commit();
      repo.git('tag', '@test/peer@1.1.0');
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('@test/peer (major');
    });

    it('accepts an approved minor version output before its publication tag exists', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.write('.changeset/fix.md', '---\n"@test/demo": minor\n---\nBreaking demo.\n');
      repo.commit();
      repo.bump({ version: '1.2.0' });
      const result = repo.check();
      expect(result.output).toContain('1 versioned packages awaiting tags');
      expect(result.status).toBe(0);
    });

    it('rejects a planned minor whose approval names another version', () => {
      const repo = fixture();
      approve(repo, [{ ...demoMinor[0], version: '1.3.0' }]);
      declareDemoMinor(repo);
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('@test/demo (minor: 1.1.0 -> 1.2.0; unapproved minor, approval is for 1.3.0)');
      expect(result.output).toContain('{ "package": "@test/demo", "type": "minor", "version": "1.2.0", "reason": "所有者已批准（');
    });

    it('only warns about an approval whose version is already published (tag exists)', () => {
      // A published approval cannot authorize a new minor, so it must not fail every PR merged
      // after the release (it did: zhinjs/zhin, kernel@1.8.0, 2026-12-21).
      const repo = fixture();
      approve(repo, demoMinor);
      declareDemoMinor(repo);
      repo.commit();
      repo.bump({ version: '1.2.0' });
      repo.git('tag', '@test/demo@1.2.0');
      const result = repo.check();
      expect(result.status).toBe(0);
      expect(result.output).toContain('Published entries left in .changeset/version-policy.json');
      expect(result.output).toContain('@test/demo@1.2.0 is already published (tag @test/demo@1.2.0 exists)');
    });

    it('rejects a stale approval even when a new minor would reuse it', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      declareDemoMinor(repo);
      repo.commit();
      repo.bump({ version: '1.2.0' });
      repo.git('tag', '@test/demo@1.2.0');
      declareDemoMinor(repo);
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('@test/demo (minor: 1.2.0 -> 1.3.0; unapproved minor, approval is for 1.2.0)');
    });

    it('only warns about an approval lower than the current version', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.write('packages/demo/package.json', JSON.stringify({ name: '@test/demo', version: '1.3.0' }));
      repo.commit();
      repo.git('tag', '@test/demo@1.3.0');
      const result = repo.check();
      expect(result.status).toBe(0);
      expect(result.output).toContain('Published entries left in .changeset/version-policy.json');
      expect(result.output).toContain('@test/demo@1.2.0 is lower than the current version 1.3.0');
      expect(result.output).not.toContain('Stale entries in .changeset/version-policy.json');
    });

    it('rejects an orphan approval for a package the plan does not bump as a minor', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('@test/demo@1.2.0 is not used: the release plan has no minor for @test/demo and its current version is 1.1.0');
    });

    it('rejects an approval for a package outside the workspace', () => {
      const repo = fixture();
      approve(repo, [...demoMinor, { package: '@test/gone', type: 'minor', version: '1.2.0', reason: '已删除的包' }]);
      declareDemoMinor(repo);
      repo.commit();
      const result = repo.check();
      expect(result.status).toBe(1);
      expect(result.output).toContain('@test/gone@1.2.0 is not a publishable workspace package');
    });

    it('accepts the approved minor version output in a version PR', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      declareDemoMinor(repo);
      repo.commit();
      repo.git('checkout', '-qb', 'changeset-release/main');
      repo.bump({ version: '1.2.0' });
      const result = repo.check({ GITHUB_HEAD_REF: 'changeset-release/main', GITHUB_BASE_REF: 'main' });
      expect(result.output).toContain('1 versioned packages awaiting tags');
      expect(result.status).toBe(0);
    });

    it('accepts a follow-up patch on top of an unpublished approved minor version commit', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      declareDemoMinor(repo);
      repo.commit();
      repo.bump({ version: '1.2.0' });
      repo.write('packages/demo/src/index.ts', 'export const value = 5;\n');
      repo.write('.changeset/next.md', '---\n"@test/demo": patch\n---\nNext fix.\n');
      repo.commit();
      const result = repo.check();
      expect(result.output).toContain('1 pending patch releases, 0 approved minor releases');
      expect(result.status).toBe(0);
    });

    it('only accepts a minor version commit whose version matches the approval', () => {
      const repo = fixture();
      declareDemoMinor(repo);
      repo.commit();
      repo.bump({ version: '1.2.0' });
      const versionCommit = repo.git('rev-parse', 'HEAD');
      const baseline = (version: string) => findVersionedReleaseBaseline({
        root: repo.root, directory: 'packages/demo', name: '@test/demo', version: '1.2.0',
        approvedMinors: new Map([['@test/demo', { version }]]),
      });
      expect(baseline('1.2.0')).toBe(versionCommit);
      expect(baseline('1.3.0')).toBeUndefined();
    });

    describe('minor line of the latest reachable tag', () => {
      const setVersion = (repo: ReturnType<typeof fixture>, version: string) => {
        repo.write('packages/demo/package.json', JSON.stringify({ name: '@test/demo', version }));
      };
      const tagged = () => {
        const repo = fixture();
        repo.git('tag', '@test/demo@1.1.0');
        return repo;
      };
      const failure = 'Release plan leaves the latest published minor line without an approval';

      it('rejects a planned patch on top of a hand-edited minor (1.1.0 -> 1.2.3, patch -> 1.2.4)', () => {
        const repo = tagged();
        setVersion(repo, '1.2.3');
        repo.commit();
        const result = repo.check();
        expect(result.status).toBe(1);
        expect(result.output).toContain(failure);
        expect(result.output).toContain('@test/demo: 1.2.3 -> 1.2.4, latest tag @test/demo@1.1.0; a new minor line needs an approval for exactly 1.2.4');
      });

      it('rejects a hand-edited major even under a patch plan', () => {
        const repo = tagged();
        setVersion(repo, '2.0.3');
        repo.commit();
        const result = repo.check();
        expect(result.status).toBe(1);
        expect(result.output).toContain('@test/demo: 2.0.3 -> 2.0.4, latest tag @test/demo@1.1.0; changing the major version is never allowed');
      });

      it('accepts a higher patch on the released minor line (version collision skip)', () => {
        const repo = tagged();
        setVersion(repo, '1.1.7');
        repo.commit();
        const result = repo.check();
        expect(result.output).toContain('Release plan check passed (1 pending patch releases');
        expect(result.status).toBe(0);
      });

      it('accepts the collision flow: just below an approved target, then the approved minor', () => {
        const repo = tagged();
        approve(repo, [{ ...demoMinor[0], version: '1.5.0' }]);
        setVersion(repo, '1.4.9');
        declareDemoMinor(repo);
        repo.commit();
        const result = repo.check();
        expect(result.output).toContain('0 pending patch releases, 1 approved minor releases');
        expect(result.status).toBe(0);
      });

      it('accepts a follow-up patch on top of an unpublished approved minor version commit', () => {
        const repo = tagged();
        approve(repo, demoMinor);
        declareDemoMinor(repo);
        repo.commit();
        repo.bump({ version: '1.2.0' });
        repo.write('.changeset/next.md', '---\n"@test/demo": patch\n---\nNext fix.\n');
        repo.commit();
        const result = repo.check();
        expect(result.output).toContain('1 pending patch releases, 0 approved minor releases');
        expect(result.status).toBe(0);
      });

      it('rejects a hand-edited approved version that no version commit produced', () => {
        const repo = tagged();
        approve(repo, demoMinor);
        setVersion(repo, '1.2.0');
        repo.commit();
        const result = repo.check();
        expect(result.status).toBe(1);
        expect(result.output).toContain('@test/demo: 1.2.0 -> 1.2.1, latest tag @test/demo@1.1.0; a new minor line needs an approval for exactly 1.2.1 (approval is for 1.2.0)');
      });

      it('does not compare a new package that has no tag yet', () => {
        const repo = fixture();
        setVersion(repo, '1.5.3');
        repo.commit();
        expect(repo.check().status).toBe(0);
      });

      it('ignores an older-released version line with higher numbers', () => {
        const repo = tagged();
        const old = { ...process.env, GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' };
        const oldCommit = execFileSync('git', ['commit-tree', '-m', 'old architecture', repo.git('rev-parse', 'HEAD^{tree}')], { cwd: repo.root, env: old, encoding: 'utf8' }).trim();
        execFileSync('git', ['tag', '-a', '-m', 'old', '@test/demo@7.0.1', oldCommit], { cwd: repo.root, env: old });
        const result = repo.check();
        expect(result.output).toContain('Release plan check passed');
        expect(result.status).toBe(0);
      });
    });

    describe('prereleases (not supported)', () => {
      it('rejects prerelease mode', () => {
        const repo = fixture();
        repo.write('.changeset/pre.json', JSON.stringify({ mode: 'pre', tag: 'beta', initialVersions: {}, changesets: [] }));
        repo.commit();
        const result = repo.check();
        expect(result.status).toBe(1);
        expect(result.output).toContain('Prereleases are not supported');
        expect(result.output).toContain('.changeset/pre.json exists');
        expect(result.output).not.toContain('is not used');
      });

      it('rejects a prerelease package version with a clear error instead of an orphan approval', () => {
        const repo = fixture();
        approve(repo, demoMinor);
        repo.write('packages/demo/package.json', JSON.stringify({ name: '@test/demo', version: '1.2.0-beta.0' }));
        repo.commit();
        const result = repo.check();
        expect(result.status).toBe(1);
        expect(result.output).toContain('Prereleases are not supported');
        expect(result.output).toContain('@test/demo: 1.2.0-beta.0 ->');
        expect(result.output).not.toContain('is not used');
      });
    });

    it('rejects a minor version output whose consumed changeset only declared a patch', () => {
      const repo = fixture();
      approve(repo, demoMinor);
      repo.commit();
      repo.bump({ version: '1.2.0' });
      expect(repo.check().status).toBe(1);
    });
  });

  describe('candidate coverage (PR_SCOPE_BASE)', () => {
    // The template's main carries a pending `.changeset/fix.md` for @test/demo that no PR added.
    const branch = (repo: ReturnType<typeof fixture>) => {
      const base = repo.git('rev-parse', 'HEAD');
      repo.git('checkout', '-qb', 'feature');
      return base;
    };

    it('rejects a PR that only leans on a changeset pending on main', () => {
      const repo = fixture();
      const base = branch(repo);
      repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
      repo.commit();
      expect(repo.check().status).toBe(0);
      const result = repo.check({ PR_SCOPE_BASE: base });
      expect(result.status).toBe(1);
      expect(result.output).toContain('missing patch changesets of their own');
      expect(result.output).toContain('packages/demo/src/index.ts');
    });

    it('fails the same PR in the merge queue once a version PR consumed main\'s changeset', () => {
      const repo = fixture();
      repo.git('checkout', '-qb', 'feature');
      repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
      repo.commit();
      repo.git('checkout', '-q', 'main');
      repo.bump();
      const queueBase = repo.git('rev-parse', 'HEAD');
      repo.git('merge', '--no-ff', '-qm', 'Merge feature', 'feature');
      expect(repo.check().status).toBe(1);
      expect(repo.check({ PR_SCOPE_BASE: queueBase }).status).toBe(1);
    });

    it.each([true, false])('rejects an uncovered change in a non-ASCII path (candidate range: %s)', (candidate) => {
      const repo = fixture();
      rmSync(path.join(repo.root, '.changeset/fix.md'));
      repo.commit();
      repo.git('tag', '@test/demo@1.1.0');
      const base = repo.git('rev-parse', 'HEAD');
      repo.write('packages/demo/commands/地震/index.ts', 'export {};\n');
      repo.commit();
      const result = repo.check(candidate ? { PR_SCOPE_BASE: base } : {});
      expect(result.status).toBe(1);
      expect(result.output).toContain('packages/demo/commands/地震/index.ts');
    });

    it('accepts a PR with its own changeset', () => {
      const repo = fixture();
      const base = branch(repo);
      repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
      repo.write('.changeset/own.md', '---\n"@test/demo": patch\n---\nOwn fix.\n');
      repo.commit();
      const result = repo.check({ PR_SCOPE_BASE: base });
      expect(result.output).toContain('Release plan check passed');
      expect(result.status).toBe(0);
    });

    it('accepts an empty changeset only while the PR changes nothing publishable', () => {
      const repo = fixture();
      const base = branch(repo);
      repo.write('.changeset/empty.md', '---\n---\n');
      repo.write('packages/demo/tests/example.test.ts', 'it("works", () => {});\n');
      repo.commit();
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(0);
      repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
      repo.commit();
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(1);
    });

    it('accepts a dependent bumped by the PR\'s own changeset', () => {
      const repo = fixture();
      repo.write('packages/dependent/package.json', JSON.stringify({
        // An exact range: a demo patch leaves it, so Changesets bumps the dependent too.
        name: '@test/dependent', version: '1.1.0', dependencies: { '@test/demo': '1.1.0' },
      }));
      repo.write('packages/dependent/src/index.ts', 'export const dependent = 1;\n');
      repo.write('packages/dependent/CHANGELOG.md', '# Dependent\n\n## 1.1.0\n');
      repo.commit();
      repo.git('tag', '@test/dependent@1.1.0');
      const base = branch(repo);
      repo.write('packages/dependent/src/index.ts', 'export const dependent = 2;\n');
      repo.write('.changeset/own.md', '---\n"@test/demo": patch\n---\nOwn fix.\n');
      repo.commit();
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(0);
    });

    it('accepts a version PR', () => {
      const repo = fixture();
      const base = repo.git('rev-parse', 'HEAD');
      repo.git('checkout', '-qb', 'changeset-release/main');
      repo.bump();
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(0);
    });

    it('accepts a version commit already tagged inside the candidate range', () => {
      const repo = fixture();
      const base = repo.git('rev-parse', 'HEAD');
      repo.bump();
      repo.git('tag', '@test/demo@1.1.1');
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(0);
    });

    it('accepts a version PR built on an older main', () => {
      const repo = fixture();
      repo.git('checkout', '-qb', 'changeset-release/main');
      repo.bump();
      repo.git('checkout', '-q', 'main');
      repo.write('docs.md', 'newer main\n');
      repo.commit();
      const base = repo.git('rev-parse', 'HEAD');
      repo.git('merge', '--no-ff', '-qm', 'Merge version PR', 'changeset-release/main');
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(0);
    });

    describe('version PR queued behind a PR with its own changeset', () => {
      const pretty = (version: string, extra = {}) =>
        `${JSON.stringify({ name: '@test/demo', version, type: 'module', files: ['src'], license: 'MIT', ...extra }, null, 2)}\n`;
      const lines = (changed?: number) => Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i === changed ? -1 : i};\n`).join('');
      type Edit = (repo: ReturnType<typeof fixture>) => void;
      /** `versionPr` runs on the version branch, `feature` in a PR without a changeset queued in the same group. */
      function queued({ ahead = {}, versionPr, aheadEdit, feature }: { ahead?: object; versionPr?: Edit; aheadEdit?: Edit; feature?: Edit } = {}) {
        const repo = fixture();
        repo.write('packages/demo/package.json', pretty('1.1.0'));
        repo.write('packages/demo/src/list.ts', lines());
        repo.commit();
        repo.git('checkout', '-qb', 'changeset-release/main');
        repo.write('packages/demo/package.json', pretty('1.1.1'));
        repo.write('packages/demo/CHANGELOG.md', '# Demo\n\n## 1.1.1\n\n### Patch Changes\n\nFix demo.\n\n## 1.1.0\n');
        rmSync(path.join(repo.root, '.changeset/fix.md'));
        repo.commit();
        versionPr?.(repo);
        repo.git('checkout', '-q', 'main');
        repo.write('.changeset/ahead.md', '---\n"@test/demo": patch\n---\nQueued ahead.\n');
        repo.write('packages/demo/src/index.ts', 'export const value = 2;\n');
        repo.write('packages/demo/package.json', pretty('1.1.0', ahead));
        const beforeAhead = repo.git('rev-parse', 'HEAD');
        aheadEdit?.(repo);
        repo.commit();
        const base = repo.git('rev-parse', 'HEAD');
        if (feature) {
          repo.git('checkout', '-qb', 'feature', aheadEdit ? beforeAhead : base);
          feature(repo);
          repo.commit();
          repo.git('checkout', '-q', 'main');
          repo.git('merge', '--no-ff', '-qm', 'Merge feature', 'feature');
        }
        repo.git('merge', '--no-ff', '-qm', 'Merge version PR', 'changeset-release/main');
        return repo.check({ PR_SCOPE_BASE: base });
      }

      it('accepts the bump of a package the other changeset plans', () => {
        const result = queued();
        expect(result.output).toContain('Release plan check passed');
        expect(result.status).toBe(0);
      });

      it('accepts it when the PR ahead edited the same package.json', () => {
        const result = queued({ ahead: { sideEffects: false } });
        expect(result.output).toContain('Release plan check passed');
        expect(result.status).toBe(0);
      });

      it.each([{}, { sideEffects: false }])('still rejects a change made on top of the version commit (package.json ahead: %j)', (ahead) => {
        const result = queued({ ahead, versionPr: (repo) => {
          repo.write('packages/demo/src/extra.ts', 'export {};\n');
          repo.commit();
        } });
        expect(result.status).toBe(1);
        expect(result.output).toContain('packages/demo/src/extra.ts');
        expect(result.output).not.toContain('packages/demo/package.json');
      });

      it.each<[string, { feature: Edit; aheadEdit?: Edit }, string]>([
        ['edits package.json and source', {
          feature: (repo) => {
            repo.write('packages/demo/package.json', pretty('1.1.0', { sideEffects: false }));
            repo.write('packages/demo/src/extra.ts', 'export {};\n');
          },
        }, 'src/extra.ts'],
        ['edits a file the PR ahead renamed', {
          aheadEdit: (repo) => repo.git('mv', 'packages/demo/src/list.ts', 'packages/demo/src/renamed.ts'),
          feature: (repo) => repo.write('packages/demo/src/list.ts', lines(20)),
        }, 'src/renamed.ts'],
        ['moves a file out of the package', {
          feature: (repo) => {
            mkdirSync(path.join(repo.root, 'internal'), { recursive: true });
            repo.git('mv', 'packages/demo/src/list.ts', 'internal/list.ts');
          },
        }, 'src/list.ts'],
        ['reverts the PR ahead', {
          feature: (repo) => repo.write('packages/demo/src/index.ts', 'export const value = 1;\n'),
        }, 'src/index.ts'],
      ])('still rejects a PR in the same group that %s', (_name, edits, file) => {
        const result = queued(edits);
        expect(result.status).toBe(1);
        expect(result.output).toContain(`packages/demo/${file}`);
      });
    });

    it('measures from the merge base, ignoring changes main made after the PR branched', () => {
      const repo = fixture();
      const branchPoint = branch(repo);
      repo.write('docs.md', 'unrelated\n');
      repo.commit();
      repo.git('checkout', '-q', 'main');
      repo.bump();
      repo.write('packages/demo/src/index.ts', 'export const value = 9;\n');
      repo.commit();
      const mainTip = repo.git('rev-parse', 'HEAD');
      repo.git('checkout', '-q', 'feature');
      expect(branchPoint).not.toBe(mainTip);
      expect(repo.check({ PR_SCOPE_BASE: mainTip }).status).toBe(0);
    });

    it('rejects a PR that reverts a file main changed after the tag', () => {
      const repo = fixture();
      repo.bump();
      repo.git('tag', '@test/demo@1.1.1');
      repo.write('packages/demo/src/index.ts', 'export const value = 5;\n');
      repo.write('.changeset/main-fix.md', '---\n"@test/demo": patch\n---\nMain fix.\n');
      repo.commit();
      const base = branch(repo);
      repo.write('packages/demo/src/index.ts', 'export const value = 1;\n');
      repo.commit();
      expect(repo.check({ PR_SCOPE_BASE: base }).status).toBe(1);
    });

    it('rejects a malformed base', () => {
      const repo = fixture();
      const result = repo.check({ PR_SCOPE_BASE: 'main' });
      expect(result.status).toBe(1);
      expect(result.output).toContain('PR_SCOPE_BASE must be a full commit SHA');
    });
  });
});

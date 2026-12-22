#!/usr/bin/env node

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  findLatestReleasedVersions,
  findMinorLineViolations,
  findMissingVersionTags,
  findPrereleaseReleases,
  findStaleApprovals,
  findUnapprovedMinorReleases,
  findVersionedReleaseBaseline,
  findUncoveredPackageChanges,
  isMinorReleaseVersion,
} from './release-version-coverage.mjs';
import { findPlannedCollisions, readRegistryVersions } from './registry-version-collisions.mjs';

const root = path.resolve(import.meta.dirname, '..');
const changesetDir = path.join(root, '.changeset');
const versionPolicyPath = path.join(changesetDir, 'version-policy.json');

function expandBrace(glob) {
  const match = /\{([^}]+)\}/u.exec(glob);
  if (!match) return [glob];
  const [whole, body] = match;
  return body.split(',').flatMap((alt) =>
    expandBrace(glob.slice(0, match.index) + alt.trim() + glob.slice(match.index + whole.length)));
}

function listWorkspacePackages() {
  const workspacePath = path.join(root, 'pnpm-workspace.yaml');
  const globs = [];
  if (fs.existsSync(workspacePath)) {
    const yaml = fs.readFileSync(workspacePath, 'utf8');
    const packagesSection = /^packages:\s*$/m.exec(yaml);
    if (packagesSection) {
      const tail = yaml.slice(packagesSection.index + packagesSection[0].length);
      for (const line of tail.split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const match = /^\s+-\s+(?:'([^']+)'|"([^"]+)"|([^\s#]+))/.exec(line);
        if (!match) break;
        globs.push(match[1] ?? match[2] ?? match[3]);
      }
    }
  }
  const seenDirs = new Set();
  const packages = [];
  for (const glob of globs) {
    for (const pattern of expandBrace(glob)) {
      const starAt = pattern.indexOf('*');
      const dirs = [];
      if (starAt === -1) {
        if (fs.existsSync(path.join(root, pattern, 'package.json'))) dirs.push(pattern);
      } else {
        const parent = pattern.slice(0, starAt).replace(/\/$/u, '');
        const absParent = path.join(root, parent);
        if (fs.existsSync(absParent)) {
          for (const entry of fs.readdirSync(absParent, { withFileTypes: true })) {
            if (entry.isDirectory() && fs.existsSync(path.join(absParent, entry.name, 'package.json'))) {
              dirs.push(parent ? `${parent}/${entry.name}` : entry.name);
            }
          }
        }
      }
      for (const dir of dirs) {
        const normalizedDir = dir.replaceAll('\\', '/');
        if (seenDirs.has(normalizedDir)) continue;
        seenDirs.add(normalizedDir);
        const pkgPath = path.join(root, normalizedDir);
        const manifest = JSON.parse(fs.readFileSync(path.join(pkgPath, 'package.json'), 'utf8'));
        if (!manifest.private && manifest.name && manifest.version) {
          packages.push({
            name: manifest.name,
            version: manifest.version,
            path: pkgPath,
            directory: normalizedDir,
          });
        }
      }
    }
  }
  return packages;
}

function resolveChangesetBin() {
  const searchBases = [
    import.meta.url,
    ...(process.env.INIT_CWD ? [path.join(process.env.INIT_CWD, 'package.json')] : []),
    ...(process.env.PATH ?? '')
      .split(path.delimiter)
      .filter((entry) => entry.endsWith(path.join('node_modules', '.bin')))
      .map((entry) => path.join(entry, '..', '..', 'package.json')),
  ];
  for (const base of searchBases) {
    try {
      return createRequire(base).resolve('@changesets/cli/bin.js');
    } catch {
      // continue searching
    }
  }
  return null;
}

function readChangesetDeclarations() {
  const declarations = [];

  for (const entry of fs.readdirSync(changesetDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name === 'README.md') {
      continue;
    }

    const text = fs.readFileSync(path.join(changesetDir, entry.name), 'utf8');
    const sections = text.split(/^---\s*$/m);
    if (sections.length < 3) continue;

    for (const line of sections[1].split('\n')) {
      const match = line.match(/^\s*['"]?([^'"]+)['"]?\s*:\s*(major|minor|patch)\s*$/);
      if (match) {
        declarations.push({
          changeset: entry.name,
          package: match[1],
          type: match[2],
        });
      }
    }
  }

  return declarations;
}

function readVersionTags() {
  const tags = spawnSync(
    'git',
    ['for-each-ref', '--format=%(objectname) %(*objectname) %(refname:strip=2)', 'refs/tags'],
    { cwd: root, encoding: 'utf8' },
  );
  if (tags.status !== 0) {
    process.stderr.write(tags.stdout);
    process.stderr.write(tags.stderr);
    process.exit(tags.status ?? 1);
  }
  const existingTags = new Set();
  const tagToCommit = new Map();
  for (const line of tags.stdout.trim().split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]+)\s+([0-9a-f]*)\s+(.+)$/.exec(line);
    if (match) {
      const [, obj, peeled, tagName] = match;
      existingTags.add(tagName);
      tagToCommit.set(tagName, peeled || obj);
    }
  }
  // Commit date of each tag (peeled for annotated tags): the most recently released version is
  // the baseline, so tags of an abandoned, higher-numbered version line (the pre-1.x
  // architecture's `@zhin.js/cli@4.0.1`, released before the 1.x reset) do not set it.
  const dates = spawnSync(
    'git',
    ['for-each-ref', '--format=%(committerdate:unix) %(*committerdate:unix) %(refname:strip=2)', 'refs/tags'],
    { cwd: root, encoding: 'utf8' },
  );
  if (dates.status !== 0) {
    process.stderr.write(dates.stdout);
    process.stderr.write(dates.stderr);
    process.exit(dates.status ?? 1);
  }
  const tagDates = new Map();
  for (const line of dates.stdout.trim().split('\n').filter(Boolean)) {
    const match = /^(\d*)\s+(\d*)\s+(.+)$/.exec(line);
    if (match) tagDates.set(match[3], Number(match[2] || match[1]) || undefined);
  }
  return { existingTags, tagToCommit, tagDates };
}

function isMergeCommit(commit) {
  return spawnSync('git', ['rev-parse', '--quiet', '--verify', `${commit}^2`], { cwd: root }).status === 0;
}

/** The tree of `base` with `commit` merged in and nothing else (conflicts keep their markers). */
function mergedTree(base, commit) {
  const result = spawnSync('git', ['merge-tree', '--write-tree', '--no-messages', '--name-only', base, commit], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0 && result.status !== 1) {
    process.stderr.write(result.stderr ?? '');
    process.exit(1);
  }
  return result.stdout.split('\n')[0];
}

function readWorkspacePackagesWithVersionTags({ packages, existingTags, tagToCommit }, plannedPackages, approvedMinors, candidateRange) {
  const evidenceCache = new Map();
  const versionedBaselines = new Map();
  for (const pkg of packages) {
    if (existingTags.has(`${pkg.name}@${pkg.version}`)) continue;
    // A pending changeset covers the package repository-wide, but candidate coverage ignores
    // changesets of the base branch: a version PR queued behind a PR that adds one still needs
    // its version commit recognised. Only packages the candidate touched are worth the lookup.
    if (plannedPackages.has(pkg.name)
      && !candidateRange?.changedFiles.some((file) => file.startsWith(`${pkg.directory}/`))) continue;
    const find = (ref) => findVersionedReleaseBaseline({
      root,
      directory: pkg.directory,
      name: pkg.name,
      version: pkg.version,
      evidenceCache,
      approvedMinors,
      ref,
    });
    let baseline = find('HEAD');
    // When both sides edited package.json, the merge commit itself carries the bump. As a baseline
    // it would hide everything else it merged, so follow the merged branch to the version commit
    // (none there: no baseline, and the bump counts as an uncovered change).
    while (candidateRange && baseline && isMergeCommit(baseline)) {
      baseline = find(`${baseline}^2`);
    }
    if (baseline) versionedBaselines.set(pkg.name, baseline);
  }
  const missingTags = findMissingVersionTags({
    packages: packages.filter((pkg) => !versionedBaselines.has(pkg.name)),
    plannedPackages,
    existingTags,
  });
  if (missingTags.length > 0) {
    console.error('Unplanned publishable packages are missing current version tags:');
    for (const tag of missingTags) console.error(`- ${tag}`);
    process.exit(1);
  }

  const diffByBaseline = new Map();
  const coveragePackages = packages
    .filter((pkg) => !plannedPackages.has(pkg.name))
    .map((pkg) => {
      const baselineRef = versionedBaselines.get(pkg.name) ?? `${pkg.name}@${pkg.version}`;
      const baselineCommit = tagToCommit.get(baselineRef) ?? baselineRef;
      let allChanged = diffByBaseline.get(baselineCommit);
      if (!allChanged) {
        const diff = spawnSync(
          'git',
          ['diff', '-z', '--name-only', `${baselineCommit}..HEAD`],
          { cwd: root, encoding: 'utf8' },
        );
        if (diff.status !== 0) {
          process.stderr.write(diff.stdout);
          process.stderr.write(diff.stderr);
          process.exit(diff.status ?? 1);
        }
        allChanged = diff.stdout.split('\0').filter(Boolean);
        diffByBaseline.set(baselineCommit, allChanged);
      }
      const directory = pkg.directory;
      const prefix = `${directory}/`;
      return {
        name: pkg.name,
        version: pkg.version,
        directory,
        changedFiles: allChanged.filter((file) => file.startsWith(prefix)),
      };
    });
  return { packages: coveragePackages, versionedCount: versionedBaselines.size, versionedBaselines };
}

function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exit(result.status ?? 1);
  }
  return result.stdout.trim();
}

/** Paths from `git diff --name-only`. `-z`: otherwise git quotes non-ASCII paths (`commands/地震/`) and no prefix matches. */
function changedPaths(args) {
  return gitOutput(['diff', '-z', '--name-only', ...args]).split('\0').filter(Boolean);
}

/**
 * CI passes the candidate's comparison base (`PR_SCOPE_BASE`: the PR base, the merge group base
 * or the commit before a push). Coverage then only looks at what this candidate itself changed,
 * measured from where it diverged from that base, and only counts changesets it added or edited
 * itself: main's pending changesets disappear once a version PR consumes them, so a PR that
 * leaned on them would pass its own CI and then fail — and evict every PR behind it — in the
 * merge queue. Without the variable (local runs, full validation) the check stays repository-wide.
 */
function readCandidateRange() {
  const base = process.env.PR_SCOPE_BASE?.trim();
  if (!base) return undefined;
  if (!/^[0-9a-f]{40}$/u.test(base) || /^0+$/u.test(base)) {
    console.error(`PR_SCOPE_BASE must be a full commit SHA (got ${JSON.stringify(base)}).`);
    process.exit(1);
  }
  const mergeBase = gitOutput(['merge-base', base, 'HEAD']);
  const changedFiles = changedPaths(['--no-renames', `${mergeBase}..HEAD`]);
  const ownChangesets = changedPaths(['--diff-filter=d', `${mergeBase}..HEAD`, '--', '.changeset'])
    .filter((file) => /^\.changeset\/[^/]+\.md$/u.test(file) && !/^\.changeset\/README\.md$/iu.test(file));
  return { base, mergeBase, changedFiles, ownChangesets };
}

/**
 * Packages released by the candidate's own changesets, dependents included (`changeset status
 * --since` reads only changesets added or edited since the merge base).
 */
function readCandidatePlannedPackages(range) {
  // `--since` exits 1 when packages changed but it finds no changeset, so skip it then.
  if (range.ownChangesets.length === 0) return new Set();
  const candidatePlan = readChangesetStatus([`--since=${range.mergeBase}`]);
  return new Set(candidatePlan.releases.filter((release) => release.type !== 'none').map((release) => release.name));
}

/**
 * Per package: files the candidate changed. When the package's release baseline (its version tag,
 * or the version commit awaiting a tag) is in the candidate's own commits (`mergeBase..HEAD`), only
 * files that differ from the merge base with just that baseline merged in count: a version PR's
 * bump (alone or in a merge group) is not an unreleased change, whatever main changed meanwhile,
 * and anything added to the candidate after or beside it is. A baseline at or before the merge base filters nothing:
 * a PR that reverts a file main changed after the tag still changes the package.
 */
function readCandidateCoveragePackages({ packages, tagToCommit, versionedBaselines }, range) {
  const diffByBaseline = new Map();
  const changedSince = (baselineCommit) => {
    if (!diffByBaseline.has(baselineCommit)) {
      const expected = mergedTree(range.mergeBase, baselineCommit);
      diffByBaseline.set(baselineCommit, new Set(changedPaths(['--no-renames', expected, 'HEAD'])));
    }
    return diffByBaseline.get(baselineCommit);
  };
  const insideRangeCache = new Map();
  const insideRange = (commit) => {
    if (!insideRangeCache.has(commit)) {
      const isAncestor = (ancestor, descendant) => spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd: root }).status === 0;
      // Git's `mergeBase..HEAD`: also true for a version commit built on an older main.
      insideRangeCache.set(commit, isAncestor(commit, 'HEAD') && !isAncestor(commit, range.mergeBase));
    }
    return insideRangeCache.get(commit);
  };
  return packages.map((pkg) => {
    const prefix = `${pkg.directory}/`;
    let changedFiles = range.changedFiles.filter((file) => file.startsWith(prefix));
    const baselineRef = versionedBaselines.get(pkg.name) ?? `${pkg.name}@${pkg.version}`;
    const baselineCommit = tagToCommit.get(baselineRef) ?? (versionedBaselines.has(pkg.name) ? baselineRef : undefined);
    if (changedFiles.length > 0 && baselineCommit && insideRange(baselineCommit)) {
      const sinceBaseline = changedSince(baselineCommit);
      changedFiles = changedFiles.filter((file) => sinceBaseline.has(file));
    }
    return { name: pkg.name, version: pkg.version, directory: pkg.directory, changedFiles };
  });
}

const versionPolicy = JSON.parse(fs.readFileSync(versionPolicyPath, 'utf8'));
if (versionPolicy.defaultReleaseType !== 'patch') {
  console.error('.changeset/version-policy.json must keep defaultReleaseType=patch');
  process.exit(1);
}

/**
 * `approvedNonPatchReleases`: `[{ package, type: 'minor', version, reason }]`, at most one entry
 * per package. `version` is the one approved target (`X.Y.0`): the release plan may bump
 * `package` as a minor only to exactly that version, and a version commit may carry it before
 * its tag exists. A major is never allowed, approved or not. Delete an entry once its version
 * is published (a published entry only warns: at most it could re-target that released version,
 * which the registry collision check rejects); entries for unknown packages and unused entries
 * fail this check (see `findStaleApprovals`), so an old approval can never authorize a new minor.
 */
function readApprovedMinors(policy) {
  const approvals = policy.approvedNonPatchReleases ?? [];
  if (!Array.isArray(approvals)) {
    console.error('.changeset/version-policy.json approvedNonPatchReleases must be an array');
    process.exit(1);
  }
  const approved = new Map();
  const problems = [];
  for (const [index, approval] of approvals.entries()) {
    const where = `approvedNonPatchReleases[${index}]`;
    if (!approval || typeof approval !== 'object' || Array.isArray(approval)) {
      problems.push(`${where} must be an object`);
      continue;
    }
    const { package: name, type, version, reason } = approval;
    if (typeof name !== 'string' || !name.trim()) problems.push(`${where}.package must be a package name`);
    else if (approved.has(name)) problems.push(`${where}.package ${name} is listed twice`);
    if (type !== 'minor') problems.push(`${where}.type must be "minor" (major releases are never allowed)`);
    if (version === undefined) problems.push(`${where}.version is required (the approved target version, e.g. "1.14.0")`);
    else if (!isMinorReleaseVersion(version)) problems.push(`${where}.version must be a minor release version X.Y.0 (got ${JSON.stringify(version)})`);
    if (typeof reason !== 'string' || !reason.trim()) problems.push(`${where}.reason must explain the breaking change`);
    for (const key of Object.keys(approval)) {
      if (!['package', 'type', 'version', 'reason'].includes(key)) problems.push(`${where} has unknown key ${key}`);
    }
    if (typeof name === 'string' && name.trim() && type === 'minor' && !approved.has(name)) approved.set(name, { version, reason });
  }
  if (problems.length > 0) {
    console.error('Invalid .changeset/version-policy.json:');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  return approved;
}

// Prerelease mode (`changeset pre enter`) is not supported: the version policy, approvals
// (`X.Y.0` only), tag baselines and registry checks all assume stable `X.Y.Z` versions.
const PRERELEASE_UNSUPPORTED = 'Prereleases are not supported by this repository\'s release policy '
  + '(approvals, tags and registry checks only handle stable X.Y.Z versions; see docs/contributing/publishing.md).';
if (fs.existsSync(path.join(changesetDir, 'pre.json'))) {
  console.error(`${PRERELEASE_UNSUPPORTED}\n- .changeset/pre.json exists: run \`pnpm changeset pre exit\` and delete .changeset/pre.json, then release stable versions.`);
  process.exit(1);
}

/** A complete approval entry to paste into approvedNonPatchReleases (the reason is a placeholder). */
function approvalEntry(name, version) {
  const reason = '所有者已批准（zhinjs/zhin#<issue>，<YYYY-MM-DD>）：<破坏性变更说明>';
  return `{ "package": ${JSON.stringify(name)}, "type": "minor", "version": ${JSON.stringify(version)}, "reason": ${JSON.stringify(reason)} }`;
}

const declarations = readChangesetDeclarations();
const approvedMinors = readApprovedMinors(versionPolicy);

// Declarations only name the package; the approved target version is matched against the
// computed release plan below.

const forbiddenDeclarations = declarations.filter((declaration) => declaration.type === 'major'
  || (declaration.type === 'minor' && !approvedMinors.has(declaration.package)));
if (forbiddenDeclarations.length > 0) {
  console.error('Changeset declarations must use patch, or minor for packages in approvedNonPatchReleases (never major):');
  for (const declaration of forbiddenDeclarations) {
    console.error(`- ${declaration.changeset}: ${declaration.package} (${declaration.type})`);
  }
  process.exit(1);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-release-plan-'));
const outputPath = path.join(tempDir, 'release-plan.json');

/** `changeset status --output` → release plan JSON; extra args (e.g. `--since`) are passed through. */
function readChangesetStatus(extraArgs = []) {
  const changesetBin = resolveChangesetBin();
  const args = ['status', ...extraArgs, '--output', outputPath];
  const result = changesetBin
    ? spawnSync(process.execPath, [changesetBin, ...args], { cwd: root, encoding: 'utf8' })
    : spawnSync('pnpm', ['changeset', ...args], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exit(result.status ?? 1);
  }
  return JSON.parse(fs.readFileSync(outputPath, 'utf8'));
}

try {
  // With no declarations, versioning has already consumed the plan (or there
  // are no releases). Changesets status would reject version PR diffs against
  // main before our history-based coverage check can validate them.
  let plan = { releases: [] };
  if (declarations.length > 0) plan = readChangesetStatus();
  const prereleases = findPrereleaseReleases(plan.releases);
  if (prereleases.length > 0) {
    console.error(PRERELEASE_UNSUPPORTED);
    for (const release of prereleases) {
      console.error(`- ${release.name}: ${release.oldVersion} -> ${release.newVersion} (use a stable X.Y.Z version in package.json)`);
    }
    process.exit(1);
  }

  // Covers dependents bumped by Changesets too: nothing major, and a minor only to the exact
  // version its approval names.
  const majorReleases = plan.releases.filter((release) => release.type === 'major');
  const unapprovedMinors = findUnapprovedMinorReleases({ releases: plan.releases, approvedMinors });
  if (majorReleases.length > 0 || unapprovedMinors.length > 0) {
    console.error('Release plan contains forbidden bumps (unapproved minor, or any major):');
    for (const release of majorReleases) {
      console.error(`- ${release.name} (major: ${release.oldVersion} -> ${release.newVersion})`);
    }
    for (const release of unapprovedMinors) {
      const approval = release.approvedVersion === undefined
        ? 'no approval'
        : `approval is for ${release.approvedVersion}`;
      console.error(`- ${release.name} (minor: ${release.oldVersion} -> ${release.newVersion}; unapproved minor, ${approval}). `
        + 'Only with the owner\'s approval, put this entry in approvedNonPatchReleases (replacing any other entry for the package) '
        + `and fill in the reason:\n    ${approvalEntry(release.name, release.newVersion)}`);
    }
    process.exit(1);
  }

  const plannedReleases = plan.releases.filter((release) => release.type !== 'none');
  const plannedPackages = new Set(plannedReleases.map((release) => release.name));
  const workspacePackages = listWorkspacePackages();
  const { existingTags, tagToCommit, tagDates } = readVersionTags();
  const currentVersions = new Map(workspacePackages.map((pkg) => [pkg.name, pkg.version]));

  // The plan's type is not enough: a patch planned on top of a hand-edited package.json can
  // still leave the latest published minor line. Compare every planned version with the
  // package's most recently released stable tag instead (packages with no tag are new and
  // skipped).
  const directories = new Map(workspacePackages.map((pkg) => [pkg.name, pkg.directory]));
  const lineEvidence = new Map();
  const lineViolations = findMinorLineViolations({
    releases: plannedReleases,
    latestReleased: findLatestReleasedVersions(tagDates),
    approvedMinors,
    currentVersions,
    hasVersionCommit: (name, version) => directories.has(name) && Boolean(findVersionedReleaseBaseline({
      root, directory: directories.get(name), name, version, evidenceCache: lineEvidence, approvedMinors,
    })),
  });
  if (lineViolations.length > 0) {
    console.error('Release plan leaves the latest published minor line without an approval:');
    for (const hit of lineViolations) {
      if (hit.problem === 'major') {
        console.error(`- ${hit.name}: ${hit.oldVersion} -> ${hit.newVersion}, latest tag ${hit.name}@${hit.released}; `
          + 'changing the major version is never allowed. Restore package.json to the released major.');
      } else {
        console.error(`- ${hit.name}: ${hit.oldVersion} -> ${hit.newVersion}, latest tag ${hit.name}@${hit.released}; `
          + `a new minor line needs an approval for exactly ${hit.newVersion}`
          + `${hit.approvedVersion === undefined ? '' : ` (approval is for ${hit.approvedVersion})`}. `
          + 'Do not hand-edit package.json into a new minor: keep it on the released line and declare a minor changeset '
          + 'with an approved X.Y.0 target (for a version collision, set package.json just below the approved target, '
          + 'see docs/contributing/publishing.md).');
      }
    }
    process.exit(1);
  }

  const staleApprovals = findStaleApprovals({
    approvedMinors,
    plannedMinors: new Map(plannedReleases
      .filter((release) => release.type === 'minor')
      .map((release) => [release.name, release.newVersion])),
    currentVersions,
    existingTags,
  });
  // A published approval can no longer authorize anything (see findStaleApprovals), so it is a
  // leftover to clean up, not a reason to fail every PR merged after the release.
  const spentApprovals = staleApprovals.filter((stale) => stale.spent);
  if (spentApprovals.length > 0) {
    console.warn('Published entries left in .changeset/version-policy.json approvedNonPatchReleases (delete them when convenient):');
    for (const stale of spentApprovals) console.warn(`- ${stale.package}@${stale.version} ${stale.problem}`);
  }
  const blockingApprovals = staleApprovals.filter((stale) => !stale.spent);
  if (blockingApprovals.length > 0) {
    console.error('Stale entries in .changeset/version-policy.json approvedNonPatchReleases (delete them):');
    for (const stale of blockingApprovals) console.error(`- ${stale.package}@${stale.version} ${stale.problem}`);
    console.error('An approval only covers one unpublished version: a new minor needs a new approval, '
      + 'and an approval nothing is about to use could silently authorize one.');
    process.exit(1);
  }

  const candidateRange = readCandidateRange();
  const coverage = readWorkspacePackagesWithVersionTags(
    { packages: workspacePackages, existingTags, tagToCommit },
    plannedPackages,
    approvedMinors,
    candidateRange,
  );
  const uncovered = candidateRange
    ? findUncoveredPackageChanges({
      packages: readCandidateCoveragePackages(
        { packages: workspacePackages, tagToCommit, versionedBaselines: coverage.versionedBaselines },
        candidateRange,
      ),
      plannedPackages: readCandidatePlannedPackages(candidateRange),
    })
    : findUncoveredPackageChanges({
      packages: coverage.packages,
      plannedPackages,
    });
  if (uncovered.length > 0) {
    console.error(candidateRange
      ? `Publishable package changes since ${candidateRange.base.slice(0, 12)} are missing patch changesets of their own `
        + '(changesets already pending on the base branch do not count: a version PR may consume them first):'
      : 'Publishable package changes are missing patch changesets:');
    for (const pkg of uncovered) {
      console.error(`- ${pkg.name}@${pkg.version}`);
      for (const file of pkg.changedFiles) console.error(`  - ${file}`);
    }
    process.exit(1);
  }

  // A planned version already on npm would be skipped by `changeset publish` with only a warning.
  // Offline runs (no registry) warn locally and fail in CI, so the gate is never silently off there.
  if (process.env.ZHIN_RELEASE_REGISTRY_CHECK === 'off') {
    console.warn('Registry version check skipped (ZHIN_RELEASE_REGISTRY_CHECK=off).');
  } else try {
    const collisions = await findPlannedCollisions(plannedReleases, (name) => readRegistryVersions(name));
    if (collisions.length > 0) {
      console.error('Planned versions already exist on npm (changeset publish would skip them):');
      for (const hit of collisions) {
        console.error(`- ${hit.name}: ${hit.oldVersion} -> ${hit.newVersion}; first free minor is ${hit.suggestion}. `
          + 'Set the package.json version just below it and keep the bump, or pick another version.');
      }
      process.exit(1);
    }
  } catch (error) {
    const message = `Could not check planned versions against the npm registry: ${error instanceof Error ? error.message : String(error)}`;
    if (process.env.CI) {
      console.error(message);
      process.exit(1);
    }
    console.warn(`${message} (skipped outside CI)`);
  }

  const minorCount = plannedReleases.filter((release) => release.type === 'minor').length;
  console.log(
    `Release plan check passed (${plannedReleases.length - minorCount} pending patch releases, ${minorCount} approved minor releases, ${coverage.versionedCount} versioned packages awaiting tags).`,
  );
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

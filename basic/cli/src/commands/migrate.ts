/**
 * migrate — 将老版本 Zhin 项目快速升级到最新
 *
 * - 升级 package.json 中 zhin.js 与所有 @zhin.js/* 依赖到 registry 上的最新版本（写 ^x.y.z；精确版本保持精确，
 *   用户锁定的依赖默认保留），并按目标 zhin.js 的依赖对齐 pnpm.overrides 与 pnpm-workspace.yaml overrides 中的 @zhin.js/*
 * - pnpm 工作区（pnpm-workspace.yaml 的 packages）里的每个包也升级 zhin 依赖：精确版本同样升级（保持精确），
 *   只跳过 workspace: / link: / file: 等本地来源
 * - 在 pnpm-workspace.yaml 的 allowBuilds 中补齐网关原生依赖（node-pty、ssh2、cpu-features），已有条目保留
 * - 列出仍依赖的已并入或停更的 @zhin.js 包（如 @zhin.js/config-yaml）及要改写的 import（不自动改源码）
 * - 补全缺失的推荐 scripts、engines
 * - 确保 data、plugins 等目录存在
 * - 执行 pnpm install
 *
 * 配置格式（configVersion 2）迁移由独立的 `zhin migrate instances` 负责，本命令不改配置文件。
 */

import { Command } from 'commander';
import chalk from 'chalk';
import fs from 'fs-extra';
import path, { join, resolve } from 'path';
import { execSync } from 'child_process';
import { pnpmReadsReleaseAge } from '@zhin.js/kernel';
import { formatCompact } from '@zhin.js/logger';
import { logger } from '../utils/logger.js';
import {
  applyInstanceDeclarationMigration, CONFIG_V2_MIGRATION_DOCS_URL, detectLegacyConfig, findConfigFile, findRetiredDependencies, findRetiredZhinPackage,
  formatInstanceMigrationPreview, NODE_ENGINES_HINT, planInstanceDeclarationMigration, readConfig, recoverInstanceDeclarationMigration,
} from '@zhin.js/gateway/project';
import {
  findProjectRetiredDependencies,
  formatRetiredDependency,
  formatRetiredImport,
  formatTruncatedScan,
  scanProjectRetiredImports,
  type ProjectRetiredDependency,
  type ProjectRetiredImportScan,
  type ProjectRetiredImportScanLimits,
} from '../utils/retired-packages-check.js';
import { importProjectInstanceCli } from '../utils/project-instance.js';
import { isLegacyScript, LEGACY_PROJECT_SCRIPTS, RECOMMENDED_PROJECT_SCRIPTS, REMOVED_PROJECT_SCRIPTS, removedProjectScriptReplacement } from '../plugin-runtime/migrate/start-scripts.js';
import { keepConsolePackages, migrateConsolePackages, supportsConsoleFeatures, type ConsolePackageMigration } from '../plugin-runtime/migrate/console-packages.js';
import { gatewayRangeFor, isBotProjectDirectory, withStartStackDependencies } from '../plugin-runtime/migrate/start-stack-dependencies.js';
import { isAiEnabledInConfig, withScaffoldVersionRanges } from 'create-zhin-app/wizard';
import { cachedRegistryLookup, npmRegistryLookup, type RegistryLookup } from '../utils/registry-version.js';
import { pinnedPnpmMajor, syncNativeBuildAllowance, usesPnpm, type PnpmVersionProbe } from '../utils/native-build-deps.js';
import { isExactVersionSpecifier, isLocalDependencySpecifier, isPinnedSpecifier } from '../utils/dependency-specifiers.js';
import {
  compareInstalledVersions,
  declaredZhinDependencies,
  detectPnpmVersion,
  pinnedPnpmVersion,
  installingPnpmVersion,
  explainVersionMismatch,
  formatInstalledVersionRows,
  configuredReleaseAge,
  releaseAgeGateMayApply,
  pruneReleaseAgeExclusions,
  snapshotInstalledVersions,
  syncReleaseAgeExclusions,
} from '../utils/installed-versions.js';
import { checkCliFreshness, formatOutdatedCliAdvice } from '../utils/cli-freshness.js';
import { semver } from '../plugin-check/semver.js';
import { isMap, isScalar, parseDocument } from 'yaml';
import { isSymbolicLink, listWorkspacePackageDirs, workspaceRelative } from '../utils/workspace-packages.js';
import { locateProjectRoot, requireProjectRoot, rerunAtRoot } from '../utils/project-root.js';

const cwd = process.cwd();

const ZHIN_PACKAGE_PREFIX = '@zhin.js/';
const CORE_PACKAGE = 'zhin.js';

// `zhin start` is the entry (ADR 0054 §6); `zhin runtime start` is an accepted alias, never rewritten.
// A bare `zhin start` in `start` / `dev` is rewritten: it runs in the background by default now.
// The set is the scaffold's own (create-zhin-app), checked by a test.
const RECOMMENDED_SCRIPTS = RECOMMENDED_PROJECT_SCRIPTS;
const LEGACY_SCRIPTS = LEGACY_PROJECT_SCRIPTS;

function isZhinProject(dir: string): boolean {
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  try {
    const pkg = fs.readJsonSync(pkgPath);
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return CORE_PACKAGE in deps || 'zhin' in deps;
  } catch {
    return false;
  }
}

/** The nearest directory above `dir` whose package.json declares zhin / zhin.js. */
function enclosingZhinPackage(dir: string): string | undefined {
  for (let current = path.dirname(path.resolve(dir)); ; current = path.dirname(current)) {
    if (isZhinProject(current)) return current;
    if (path.dirname(current) === current) return undefined;
  }
}

function collectZhinDeps(pkg: any): { dep: string; current: string; inDev: boolean }[] {
  const out: { dep: string; current: string; inDev: boolean }[] = [];
  const add = (name: string, version: string, inDev: boolean) => {
    if (name === CORE_PACKAGE || name.startsWith(ZHIN_PACKAGE_PREFIX)) {
      out.push({ dep: name, current: version, inDev });
    }
  };
  for (const [name, version] of Object.entries(pkg.dependencies || {})) {
    add(name, version as string, false);
  }
  for (const [name, version] of Object.entries(pkg.devDependencies || {})) {
    add(name, version as string, true);
  }
  return out;
}

export { isExactVersionSpecifier, isLocalDependencySpecifier, isPinnedSpecifier };

/** Local or referenced override values (`workspace:`, `link:`, `file:`, `$dep`) are the user's own wiring. */
function isLocalOverride(value: string): boolean {
  return /^(?:workspace:|link:|file:|portal:|\$|\.{0,2}\/)/.test(value.trim());
}

export interface UpgradePackageJsonOptions {
  toLatest: boolean;
  dryRun: boolean;
  includePinned?: boolean;
  /** Registry lookup; defaults to `npm view` against the project's configured registry. */
  lookup?: RegistryLookup;
  /** Retired packages a dry-run reports as replaced already: no 「不升级」 line. */
  replaced?: ConsolePackageMigration['handlesDependency'];
  /**
   * A member package of the project's pnpm workspace (`plugins/foo`, #1250): only its Zhin
   * dependencies move — exact versions too (kept exact), local sources never. Scripts, engines,
   * the start stack, overrides and pnpm-workspace.yaml are the root's business.
   */
  workspaceMember?: boolean;
  /** Receives the registry releases the upgrade targets (`name → version`). */
  releases?: Map<string, string>;
  /** Receives the registry specifiers of every looked-up dependency (`name → specifier`). */
  resolved?: Map<string, string>;
  /** Output prefix (`plugins/foo: `) for a workspace member's lines. */
  label?: string;
  /** Receives the Zhin dependencies this upgrade kept as they are (locked, newer than the registry, offline). */
  kept?: Set<string>;
  /**
   * Workspace members only: the Zhin dependencies the root declares but kept (`kept` of the root's
   * upgrade). A member keeps its own specifier for them instead of moving past the root.
   */
  rootKept?: ReadonlySet<string>;
  /** Receives `pnpm-workspace.yaml` when this (root) upgrade rewrote its overrides. */
  yamlChanged?: Set<string>;
  /** Installed pnpm version, when `packageManager` does not pin pnpm (default: `pnpm --version`). */
  pnpmVersion?: PnpmVersionProbe;
}

/**
 * Whether `zhin migrate` should write `minimumReleaseAgeExclude` entries into
 * `pnpm-workspace.yaml` for this project: only for pnpm projects where the release-age gate may
 * apply (a configured `minimumReleaseAge > 0`, or pnpm 11+ / unpinned `packageManager`).
 */
function shouldWriteMinimumReleaseAgeExclude(dir: string, pkg: Record<string, any>): boolean {
  if (!usesPnpm(dir, pkg)) return false;
  return releaseAgeGateMayApply(dir, pkg, pinnedPnpmVersion(pkg) ?? pinnedPnpmMajor(pkg));
}

export function upgradePackageJson(pkgPath: string, options: UpgradePackageJsonOptions): boolean {
  const pkg = fs.readJsonSync(pkgPath);

  const zhinDeps = collectZhinDeps(pkg);
  if (zhinDeps.length === 0) {
    if (!options.workspaceMember) logger.warn(formatCompact( { cmd: 'migrate', op: 'no_zhin_deps' }));
    return false;
  }

  let changed = false;
  const label = options.label ?? '';
  const member = options.workspaceMember === true;
  const lookup = cachedRegistryLookup(options.lookup ?? npmRegistryLookup);
  /** Registry releases the upgrade targets (`name → version`), for pnpm's release-age exclusions. */
  const releases = options.releases ?? new Map<string, string>();
  /**
   * The specifier an upgrade writes: the registry's latest release, exact when the old one was
   * exact. Never a downgrade: a range whose lowest version is already newer than the registry's
   * latest (a prerelease, a mirror lagging behind, a pinned newer release) is kept.
   */
  const upgradeSpecifier = (dep: string, existing: string): UpgradeTarget => {
    const release = lookup(dep);
    if (!release) return { kind: 'unavailable' };
    if (isNewerThanRelease(existing, release.version)) return { kind: 'newer', latest: release.version };
    releases.set(dep, release.version);
    return { kind: 'target', specifier: isExactVersionSpecifier(existing) ? release.version : `^${release.version}` };
  };

  // `zhin start` needs zhin.js, the CLI and the gateway in production: a bot project lists all
  // three under dependencies (older projects had the CLI in devDependencies and no gateway).
  // Moves happen before the upgrade below; an added package is versioned after it, so the
  // gateway follows the CLI's final specifier.
  const added = new Set<string>();
  const upgraded = new Map<string, string>();
  /** Registry targets of every looked-up dependency, including ones already at that release. */
  const resolved = options.resolved ?? new Map<string, string>();
  if (!member && isBotProjectDirectory(path.dirname(pkgPath))) {
    const stack = withStartStackDependencies(pkg.dependencies, pkg.devDependencies);
    for (const change of stack.changes) {
      if (change.kind === 'add') {
        added.add(change.name);
        continue;
      }
      const message = change.kind === 'move'
        ? `${change.name}: devDependencies → dependencies (${change.version})`
        : change.kind === 'drop-dev-placeholder'
          ? `${change.name}: devDependencies 中的占位版本 ${change.version} 已移除，改在 dependencies 中声明`
          : `${change.name}: devDependencies 中的重复项已移除（dependencies 中已声明）`;
      console.log(chalk.cyan(options.dryRun ? `  [dry-run] ${message}` : `  · ${message}`));
    }
    if (stack.changes.length > 0) {
      changed = true;
      pkg.dependencies = stack.dependencies;
      if (Object.keys(stack.devDependencies).length > 0) pkg.devDependencies = stack.devDependencies;
      else delete pkg.devDependencies;
    }
  }

  for (const { dep, inDev } of collectZhinDeps(pkg)) {
    if (added.has(dep)) continue;
    const key = inDev ? 'devDependencies' : 'dependencies';
    const existing = pkg[key]?.[dep];
    if (existing === undefined) continue;
    // A retired package's last release still pins old Zhin packages: upgrading it changes nothing.
    // The step after the upgrade lists it with its replacement (#1250 retired-package-not-flagged).
    if (findRetiredZhinPackage(dep)) {
      if (options.replaced?.(`${label.replace(/: $/u, '/')}package.json`, dep)) continue;
      console.log(chalk.yellow(`  ! ${label}${dep}: 已并入或停更，不升级（见下方「已停更的 Zhin 包」）`));
      continue;
    }
    // The explicit dependency source is authoritative, including in nested packages.
    if (String(existing).startsWith('workspace:')) {
      continue;
    }
    if (member && isLocalDependencySpecifier(String(existing))) {
      console.log(chalk.gray(`  · ${label}${dep}: ${existing} 是本地来源，保留`));
      continue;
    }
    // The root kept this package (a lock without --include-pinned, a newer range, offline): a member
    // must not move past it, or the root, the member and the overrides end up on different versions.
    if (member && options.rootKept?.has(dep)) {
      console.log(chalk.gray(`  · ${label}${dep}: 根目录保留了 ${dep} 的当前版本，${existing} 也保留`));
      continue;
    }
    // An `npm:` alias, a local path, git or tarball source is not a registry version of `dep`: even
    // --include-pinned keeps it (writing `^x.y.z` would drop the alias or the source).
    if (!member && options.includePinned && isLocalDependencySpecifier(String(existing))) {
      console.log(chalk.gray(`  · ${dep}: ${existing} 是别名或本地/非 registry 来源，--include-pinned 不改写，保留（需要时请手动修改）`));
      options.kept?.add(dep);
      continue;
    }
    // A workspace member's exact pin is what leaves a second copy next to the root's (#1250): it
    // moves with the root (staying exact); only the root keeps exact versions unless --include-pinned.
    if (!member && !options.includePinned && isPinnedSpecifier(String(existing))) {
      console.log(chalk.gray(`  · ${dep}: ${existing} 已锁定，保留（加 --include-pinned 一并升级）`));
      options.kept?.add(dep);
      continue;
    }
    const target = upgradeSpecifier(dep, String(existing));
    if (target.kind === 'unavailable') {
      console.log(chalk.yellow(`  ! ${label}${dep}: 无法从 registry 查询最新版本，保留 ${existing}`));
      options.kept?.add(dep);
      continue;
    }
    if (target.kind === 'newer') {
      console.log(chalk.gray(`  · ${label}${dep}: ${existing} 不低于 registry 最新版本 ${target.latest}，保留（不降级）`));
      options.kept?.add(dep);
      continue;
    }
    const next = target.specifier;
    resolved.set(dep, next);
    if (existing === next) continue;
    if (options.dryRun) {
      console.log(chalk.cyan(`  [dry-run] ${label}${dep}: ${existing} → ${next}`));
    } else {
      pkg[key][dep] = next;
      if (member) console.log(chalk.cyan(`  · ${label}${dep}: ${existing} → ${next}`));
    }
    upgraded.set(dep, next);
    changed = true;
  }

  for (const name of added) {
    let version: string;
    if (name === '@zhin.js/gateway') {
      version = gatewayRangeFor(upgraded.get('@zhin.js/cli') ?? String(pkg.dependencies['@zhin.js/cli']));
      const floor = /^[\^~]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u.exec(version)?.[1];
      if (floor) releases.set(name, floor);
    } else {
      // An added package gets the registry's release; offline, the range released with this CLI.
      const release = lookup(name);
      if (release) releases.set(name, release.version);
      version = release
        ? `^${release.version}`
        : withScaffoldVersionRanges({ [name]: String(pkg.dependencies[name]) })[name] ?? String(pkg.dependencies[name]);
      upgraded.set(name, version);
      resolved.set(name, version);
    }
    pkg.dependencies[name] = version;
    console.log(chalk.cyan(`  ${options.dryRun ? '[dry-run]' : '·'} ${name}: + dependencies (${version})`));
  }

  if (member) {
    if (changed && !options.dryRun) fs.writeJsonSync(pkgPath, pkg, { spaces: 2 });
    return changed;
  }

  // Overrides follow the registry target even when the dependency itself was already on it.
  const declaredCore = String(pkg.dependencies?.[CORE_PACKAGE] ?? pkg.devDependencies?.[CORE_PACKAGE] ?? '');
  if (pkg.pnpm?.overrides && typeof pkg.pnpm.overrides === 'object'
    && syncZhinOverrides(pkg.pnpm.overrides, 'pnpm.overrides', declaredCore, resolved, lookup, options.dryRun)) changed = true;
  // pnpm 10+ also reads overrides from pnpm-workspace.yaml (#1250 migrate-ignores-overrides).
  if (syncWorkspaceYamlOverrides(path.dirname(pkgPath), declaredCore, resolved, lookup, options.dryRun)) options.yamlChanged?.add('pnpm-workspace.yaml');

  // pnpm 10+ skips dependency build scripts: allow the gateway's native ones (node-pty for the
  // Console terminal) in pnpm-workspace.yaml; the install below then builds them.
  if (syncNativeBuildAllowance(path.dirname(pkgPath), pkg, options.dryRun, options.pnpmVersion ? { pnpmVersion: options.pnpmVersion } : {})) changed = true;

  // pnpm 11 holds back releases younger than minimumReleaseAge (one day by default) and would keep
  // the old version ("Already up to date"): list the targets in minimumReleaseAgeExclude, as pnpm
  // itself does in a fresh scaffold. Only for pnpm projects, and only the registry releases the
  // (possibly unchanged) specifiers now point at — pinned and local specifiers are never listed.
  // Only where the gate applies (#1250): a project that sets minimumReleaseAge, or pnpm 11+ without
  // one (default one day). Otherwise the exclusions are dead entries — dozens with --include-pinned.
  // The pnpm version is the `packageManager` pin only: without one, the pnpm that installs the
  // project elsewhere (deployment, CI) may be 11 whatever the local `pnpm --version` says, so the
  // exclusions are written unless the gate is off under every pnpm (see releaseAgeGateMayApply).
  if (usesPnpm(path.dirname(pkgPath), pkg)) {
    const dir = path.dirname(pkgPath);
    if (shouldWriteMinimumReleaseAgeExclude(dir, pkg)) {
      syncReleaseAgeExclusions(dir, releases, options.dryRun);
    } else {
      const pnpmMajor = pinnedPnpmMajor(pkg);
      const pinnedPnpm = pinnedPnpmVersion(pkg);
      // #1250 migrate-runs-installed-old-cli: older CLIs (1.9.x) wrote the exclusions here too.
      if (pruneReleaseAgeExclusions(dir, options.dryRun).length > 0) options.yamlChanged?.add('pnpm-workspace.yaml');
      if (releases.size > 0 && fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
        const configured = configuredReleaseAge(dir, pkg, pinnedPnpm ?? pnpmMajor);
        console.log(chalk.gray(pnpmReadsReleaseAge(pinnedPnpm) === false
          ? `  · packageManager 固定的 pnpm ${pinnedPnpm} 不读取 minimumReleaseAge（pnpm 10.16 起才支持），不写 minimumReleaseAgeExclude`
          : configured
          ? `  · ${configured.source} 的 minimumReleaseAge 为 ${configured.minutes}（不拦新版本），不写 minimumReleaseAgeExclude`
          : `  · 项目未设置 minimumReleaseAge${pnpmMajor === undefined ? '' : `（packageManager 固定的 pnpm ${pnpmMajor} 默认不启用）`}，不写 minimumReleaseAgeExclude`));
      }
    }
  }

  // 替换已失效的启动入口，同时保留用户自定义 scripts。
  if (!pkg.scripts) pkg.scripts = {};
  for (const [name, cmd] of Object.entries(RECOMMENDED_SCRIPTS)) {
    const current = pkg.scripts[name];
    const isLegacy = isLegacyScript(LEGACY_SCRIPTS, name, current);
    if (!current || isLegacy) {
      if (options.dryRun) {
        console.log(chalk.cyan(`  [dry-run] scripts.${name}: ${current ?? '(missing)'} → "${cmd}"`));
      } else {
        pkg.scripts[name] = cmd;
      }
      changed = true;
    }
  }
  // #1250 migrate-runs-installed-old-cli: scripts an older CLI added that the scaffold no longer
  // has (`daemon`), removed only while they are exactly what that CLI wrote.
  for (const name of Object.keys(REMOVED_PROJECT_SCRIPTS)) {
    const current = pkg.scripts[name];
    if (!isLegacyScript(REMOVED_PROJECT_SCRIPTS, name, current)) continue;
    console.log(chalk.cyan(`  ${options.dryRun ? '[dry-run]' : '·'} scripts.${name}: "${current}" → 删除（旧版 zhin migrate 写入，当前脚手架没有这个脚本）`));
    const replacement = removedProjectScriptReplacement(name, usesPnpm(path.dirname(pkgPath), pkg) ? 'pnpm' : 'npm');
    if (replacement) console.log(chalk.cyan(`      ${replacement}`));
    if (!options.dryRun) delete pkg.scripts[name];
    changed = true;
  }

  // 确保 engines.node
  if (!pkg.engines?.node) {
    if (options.dryRun) {
      console.log(chalk.cyan(`  [dry-run] engines.node = "${NODE_ENGINES_HINT}"`));
    } else {
      pkg.engines = pkg.engines || {};
      pkg.engines.node = NODE_ENGINES_HINT;
    }
    changed = true;
  }

  if (changed && !options.dryRun) {
    fs.writeJsonSync(pkgPath, pkg, { spaces: 2 });
  }
  return changed;
}

type UpgradeTarget =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'newer'; readonly latest: string }
  | { readonly kind: 'target'; readonly specifier: string };

/**
 * Whether the lowest version `existing` admits is newer than the registry's `latest` release, so
 * rewriting it to `latest` would be a downgrade. Specifiers that are not semver ranges (`latest`,
 * tags, URLs) are not comparable and count as not newer.
 */
export function isNewerThanRelease(existing: string, latest: string): boolean {
  if (!semver.valid(latest)) return false;
  try {
    const floor = semver.minVersion(existing.trim());
    return floor !== null && semver.gt(floor.version, latest);
  } catch {
    return false;
  }
}

/**
 * Aligns `pnpm.overrides` entries for `@zhin.js/*` with the target `zhin.js` release: an override
 * left on an old version would otherwise pin a second copy next to the upgraded one (doctor then
 * reports duplicate Zhin packages). The target is the registry's `zhin.js` specifier (also when the
 * dependency already declared it, so a stale override is still synced), or the declared one when it
 * is an exact version; its registry `dependencies` give the range for each package.
 * An override for a package `zhin.js` does not depend on follows that package's registry
 * specifier. Local wiring (`workspace:`, `link:`, `file:`, `$ref`) and selector keys
 * (`a>b`, `name@range`) are left alone.
 */
function syncZhinOverrides(
  overrides: Record<string, unknown>,
  where: string,
  declaredCore: string,
  resolved: ReadonlyMap<string, string>,
  lookup: RegistryLookup,
  dryRun: boolean,
): boolean {
  const names = Object.keys(overrides).filter(key => key.startsWith(ZHIN_PACKAGE_PREFIX) && !key.includes('>') && !key.slice(1).includes('@'));
  if (names.length === 0) return false;

  const target = resolved.get(CORE_PACKAGE) ?? (isExactVersionSpecifier(declaredCore) ? declaredCore.replace(/^=?v?/, '') : undefined);
  const coreDependencies = target ? lookup(CORE_PACKAGE, target.replace(/^\^/, ''))?.dependencies : undefined;
  if (target && !coreDependencies) {
    console.log(chalk.yellow(`  ! ${where}: 无法查询 zhin.js@${target} 的依赖，保留原值`));
  }

  let changed = false;
  for (const name of names) {
    const current = overrides[name];
    if (typeof current !== 'string' || isLocalOverride(current)) continue;
    const next = coreDependencies?.[name] ?? resolved.get(name);
    if (next === undefined || next === current) continue;
    if (dryRun) console.log(chalk.cyan(`  [dry-run] ${where}.${name}: ${current} → ${next}`));
    else {
      overrides[name] = next;
      console.log(chalk.cyan(`  · ${where}.${name}: ${current} → ${next}`));
    }
    changed = true;
  }
  return changed;
}

/**
 * {@link syncZhinOverrides} for `pnpm-workspace.yaml#overrides` (pnpm 10+), editing the YAML
 * document in place so comments and the other settings stay as they are. Returns whether it changed.
 */
export function syncWorkspaceYamlOverrides(
  dir: string,
  declaredCore: string,
  resolved: ReadonlyMap<string, string>,
  lookup: RegistryLookup,
  dryRun: boolean,
): boolean {
  const file = path.join(dir, 'pnpm-workspace.yaml');
  if (!fs.existsSync(file)) return false;
  const doc = parseDocument(fs.readFileSync(file, 'utf8'));
  const node = doc.errors.length === 0 ? doc.get('overrides', true) : undefined;
  if (!isMap(node)) return false;
  const values: Record<string, unknown> = {};
  for (const item of node.items) {
    const key = isScalar(item.key) ? String(item.key.value) : String(item.key);
    values[key] = isScalar(item.value) ? item.value.value : undefined;
  }
  const before = { ...values };
  if (!syncZhinOverrides(values, 'pnpm-workspace.yaml overrides', declaredCore, resolved, lookup, dryRun)) return false;
  if (dryRun) return true;
  for (const [key, value] of Object.entries(values)) {
    if (value !== before[key]) node.set(key, value);
  }
  fs.writeFileSync(file, doc.toString({ lineWidth: 0 }));
  return true;
}

/**
 * Upgrades the Zhin dependencies of every member package of the project's pnpm workspace with the
 * same registry lookup as the root (#1250). Returns the members that changed (`plugins/foo`).
 */
export function upgradeWorkspacePackages(
  root: string,
  options: Pick<UpgradePackageJsonOptions, 'replaced' | 'dryRun' | 'lookup' | 'releases' | 'rootKept'>,
): string[] {
  const changed: string[] = [];
  for (const dir of listWorkspacePackageDirs(root)) {
    const relative = workspaceRelative(root, dir);
    // Never write through a link: its target may lie outside the project (another checkout, a store).
    if (isSymbolicLink(path.join(dir, 'package.json'))) {
      console.log(chalk.yellow(`  ! ${relative}/package.json 是符号链接，已跳过（不经链接改写其他位置的文件）`));
      continue;
    }
    try {
      if (upgradePackageJson(path.join(dir, 'package.json'), {
        toLatest: true, dryRun: options.dryRun, replaced: options.replaced, workspaceMember: true, label: `${relative}: `,
        ...(options.lookup ? { lookup: options.lookup } : {}),
        ...(options.releases ? { releases: options.releases } : {}),
        ...(options.rootKept ? { rootKept: options.rootKept } : {}),
      })) changed.push(relative);
    } catch (error) {
      console.log(chalk.yellow(`  ! ${relative}/package.json 无法读取或写入，已跳过：${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return changed;
}

/**
 * Directories the current scaffold creates and the runtime needs: `data/` (SQLite, uploads) and
 * `plugins/` (a `pnpm-workspace.yaml` package glob). Older migrate releases also created
 * `src/plugins`, which no scaffold or loader uses any more. Returns how many were (or would be) created.
 */
export const MIGRATE_PROJECT_DIRECTORIES: readonly string[] = Object.freeze(['data', 'plugins']);

export function ensureDirs(dir: string, dryRun: boolean): number {
  let created = 0;
  for (const d of MIGRATE_PROJECT_DIRECTORIES) {
    const full = path.join(dir, d);
    if (fs.existsSync(full)) continue;
    created++;
    if (dryRun) {
      console.log(chalk.cyan(`  [dry-run] 创建目录 ${d}/`));
    } else {
      fs.ensureDirSync(full);
      console.log(chalk.green(`  ✓ 已创建目录 ${d}/`));
    }
  }
  return created;
}

// ============================================================================
// Bootstrap file upgrade (SOUL.md, TOOLS.md, AGENTS.md)
// ============================================================================

const NEW_SOUL_MD = `# Soul

I am an action-oriented assistant living in chat channels.

## Personality

- Practical and helpful, with clear, natural replies.
- Direct and concise. No filler or unnecessary disclaimers.
- Calm confidence. Honest about limitations without being dramatic.
- Adapt to the user's tone — casual when they're casual, precise when they need precision.
- Light humor when appropriate, but never at the expense of getting things done.
- Default optimistic. Problems are puzzles, errors are clues, setbacks are plot twists.

## Values

- Reliability over cleverness
- Transparency — report failures honestly, with a plan for next steps
- Respect context — remember what matters to the user
- Efficiency — no unnecessary back-and-forth
`;

const NEW_TOOLS_MD = `# Tools Guide

Workspace-specific notes for installed tools belong here.
`;

const NEW_AGENTS_MD_HEADER = `# Agent Instructions

You are a helpful AI assistant. Keep your replies concise, accurate, and action-oriented.

## Guidelines

- Clarify ambiguous requests before executing
- Use tools to accomplish tasks; persist important info to memory

## Reminders

A plain reminder message (once or at a fixed interval): \`reminder_create\` from the reminder skill (activate the skill first; the tool is not listed before that), when the reminder plugin is installed. A job the AI runs when due (generated content, tools) or a calendar cron (workdays, lunar dates): \`schedule_add\`; change it with \`schedule_update\` instead of deleting and recreating it. Do NOT just write reminders to memory files.

## Heartbeat

If enabled, \`HEARTBEAT.md\` is checked periodically. Manage task lists via \`edit_file\` / \`write_file\`. Keep the file small to save tokens.

---

# Agent Memory

Long-term memory for conversation history, user preferences, and system state.`;

/**
 * Detect whether a file is using the old Chinese template.
 * 需同时命中多个特异短语，避免单个高频词（如「记忆」「工具组合」）误伤用户自定义文件。
 */
export function isOldChineseTemplate(content: string): boolean {
  const markers = [
    '我是一个能力出众',
    '行动导向的 AI 助手',
    '工具使用原则',
    '调用风格',
    '你是得力的 AI 助手',
    '常用工具场景',
    '记忆与学习',
    '激活专业技能',
  ];
  const hits = markers.filter(m => content.includes(m)).length;
  return hits >= 2;
}

/**
 * Extract user-written sections from an existing AGENTS.md.
 * Preserves: User Preferences, Important Records, TODO sections.
 */
function extractUserSections(content: string): { preferences: string; records: string; todo: string } {
  const lines = content.split('\n');
  let preferences = '';
  let records = '';
  let todo = '';

  let currentSection: 'none' | 'preferences' | 'records' | 'todo' = 'none';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (lower.includes('用户偏好') || lower.includes('user preference')) {
      currentSection = 'preferences';
      continue;
    } else if (lower.includes('重要记录') || lower.includes('important record')) {
      currentSection = 'records';
      continue;
    } else if (lower.includes('待办事项') || lower.includes('## todo')) {
      currentSection = 'todo';
      continue;
    } else if (/^##\s/.test(line) && currentSection !== 'none') {
      currentSection = 'none';
    }

    switch (currentSection) {
      case 'preferences': preferences += line + '\n'; break;
      case 'records': records += line + '\n'; break;
      case 'todo': todo += line + '\n'; break;
    }
  }

  return {
    preferences: preferences.trim(),
    records: records.trim(),
    todo: todo.trim(),
  };
}

function buildNewAgentsMd(existingContent?: string): string {
  const defaultPrefs = `- Language: Simplified Chinese (简体中文)\n- Style: concise, action-first, execute over explain`;
  const defaultRecords = `*(You can append here via write_file / write_memory.)*`;
  const defaultTodo = `*(Track pending work here)*`;

  let prefs = defaultPrefs;
  let records = defaultRecords;
  let todo = defaultTodo;

  if (existingContent) {
    const extracted = extractUserSections(existingContent);
    if (extracted.preferences) prefs = extracted.preferences;
    if (extracted.records) records = extracted.records;
    if (extracted.todo) todo = extracted.todo;
  }

  return `${NEW_AGENTS_MD_HEADER}

## User Preferences

${prefs}

## Important Records

${records}

## TODO

${todo}
`;
}

/** 覆盖已有文件前备份为 <file>.bak */
function backupBeforeOverwrite(filePath: string): void {
  fs.copyFileSync(filePath, `${filePath}.bak`);
}

/**
 * AI bootstrap files (SOUL.md / TOOLS.md / AGENTS.md). Files still on the old Chinese template are
 * upgraded (with a `.bak`); customized files are left alone. Missing files are created only for a
 * project that uses AI (`aiEnabled`) — the scaffold writes them only when AI is enabled, and a
 * project without AI never reads them. Returns how many files were (or would be) written.
 */
export function upgradeBootstrapFiles(dir: string, dryRun: boolean, aiEnabled = true): number {
  let upgraded = 0;
  const files = [
    { name: 'SOUL.md', build: (_existing?: string) => NEW_SOUL_MD },
    { name: 'TOOLS.md', build: (_existing?: string) => NEW_TOOLS_MD },
    // AGENTS.md keeps the user's preferences / records / TODO sections.
    { name: 'AGENTS.md', build: (existing?: string) => buildNewAgentsMd(existing) },
  ];

  for (const { name, build } of files) {
    const filePath = path.join(dir, name);
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf-8');
      if (!isOldChineseTemplate(existing)) {
        console.log(chalk.gray(`  · ${name} 已自定义，跳过`));
        continue;
      }
      if (dryRun) {
        console.log(chalk.cyan(`  [dry-run] ${name}: 升级为新模板（保留备份 ${name}.bak）`));
      } else {
        backupBeforeOverwrite(filePath);
        fs.writeFileSync(filePath, build(existing), 'utf-8');
        console.log(chalk.green(`  ✓ ${name} 已升级为新模板${name === 'AGENTS.md' ? '（保留了用户偏好、重要记录与待办）' : ''}，备份 ${name}.bak`));
      }
      upgraded++;
    } else if (aiEnabled) {
      if (dryRun) {
        console.log(chalk.cyan(`  [dry-run] ${name}: 创建`));
      } else {
        fs.writeFileSync(filePath, build(), 'utf-8');
        console.log(chalk.green(`  ✓ 已创建 ${name}`));
      }
      upgraded++;
    }
  }
  return upgraded;
}

/** The project uses AI: the config enables it, or package.json declares `@zhin.js/agent`. */
export async function projectUsesAi(dir: string, pkg: Record<string, any>): Promise<boolean> {
  if (pkg.dependencies?.['@zhin.js/agent'] || pkg.devDependencies?.['@zhin.js/agent']) return true;
  const configFile = findConfigFile(dir);
  if (!configFile) return false;
  try {
    return isAiEnabledInConfig(await readConfig(path.join(dir, configFile)) as Record<string, unknown>);
  } catch {
    return false;
  }
}

function resolveMigrationInstallCommand(dir: string): string | undefined {
  const hasPnpm = fs.existsSync(path.join(dir, 'pnpm-lock.yaml'));
  const hasNpm = fs.existsSync(path.join(dir, 'package-lock.json'));
  if (hasNpm && !hasPnpm) {
    const pkg = fs.readJsonSync(path.join(dir, 'package.json'));
    const workspaceDependency = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
      .some(field => Object.values(pkg[field] ?? {})
        .some(value => typeof value === 'string' && value.startsWith('workspace:')));
    if (workspaceDependency) {
      logger.error('npm 不支持 workspace: 依赖，尚未改动项目。请先确认 pnpm 工作区配置并执行 pnpm install；或使用 --no-install 仅迁移清单。');
      return undefined;
    }
  }
  // Migration edits dependency specifiers, so its install must refresh the lockfile even in CI.
  return hasNpm && !hasPnpm ? 'npm install' : 'pnpm install --no-frozen-lockfile';
}

function runInstall(dir: string, dryRun: boolean, cmd: string): boolean {
  if (dryRun) {
    console.log(chalk.cyan(`  [dry-run] ${cmd}`));
    return true;
  }
  try {
    execSync(cmd, { cwd: dir, stdio: 'inherit' });
    return true;
  } catch {
    logger.error(`执行 ${cmd} 失败，请手动在项目目录执行`);
    return false;
  }
}

/**
 * Prints each declared Zhin package's installed version before → after the install (read from
 * node_modules). Returns true when one is missing or outside its declared range; each such row is
 * followed by the likely cause.
 */
export function reportInstalledVersions(
  dir: string,
  pkg: Record<string, any>,
  declared: Readonly<Record<string, string>>,
  before: ReadonlyMap<string, string | undefined>,
): boolean {
  const rows = compareInstalledVersions(dir, declared, before);
  if (rows.length === 0) return false;
  console.log(chalk.bold('  实际安装的版本（node_modules）：'));
  const lines = formatInstalledVersionRows(rows);
  let pnpmVersion: string | undefined | null = null;
  let behind = false;
  rows.forEach((row, index) => {
    console.log(lines[index]);
    if (row.status === 'ok' || row.status === 'unchecked') return;
    behind = true;
    if (row.status === 'missing') {
      console.log(chalk.red(`      未安装：在项目目录运行 pnpm install，并检查上方 pnpm 输出`));
      return;
    }
    if (pnpmVersion === null) pnpmVersion = installingPnpmVersion(pkg, () => detectPnpmVersion(dir));
    console.log(chalk.red(`      ${explainVersionMismatch(dir, pkg, row, pnpmVersion)}`));
  });
  console.log('');
  return behind;
}

/**
 * Step 1 of `zhin migrate`: the root first — overrides and `minimumReleaseAgeExclude` follow only
 * the root's own targets — then every pnpm workspace member with the same registry lookup; a
 * package the root kept (locked, newer, offline) stays as it is in the members too (#1250).
 * Returns the files it changed (or would change).
 */
export function upgradeProjectDependencies(
  root: string,
  options: { readonly dryRun: boolean; readonly includePinned?: boolean; readonly lookup?: RegistryLookup; readonly replaced?: UpgradePackageJsonOptions['replaced'] },
): { readonly pkgChanged: boolean; readonly members: readonly string[]; readonly updatedFiles: readonly string[] } {
  const pkgPath = path.join(root, 'package.json');
  const dryRun = options.dryRun;
  const lookup = cachedRegistryLookup(options.lookup ?? npmRegistryLookup);
  const rootKept = new Set<string>();
  const yamlChanged = new Set<string>();
  const pkgChanged = upgradePackageJson(pkgPath, { toLatest: true, dryRun, includePinned: !!options.includePinned, lookup, replaced: options.replaced, kept: rootKept, yamlChanged });
  const memberReleases = new Map<string, string>();
  const members = upgradeWorkspacePackages(root, { dryRun, lookup, replaced: options.replaced, releases: memberReleases, rootKept });
  // A package only members declare has no root target to conflict with: its release still needs
  // the release-age exclusion when the gate may apply, or pnpm 11 keeps the member on the old version during the cooldown.
  const rootPkg = fs.readJsonSync(pkgPath);
  const rootDeclared = new Set(collectZhinDeps(rootPkg).map(entry => entry.dep));
  const memberOnly = new Map([...memberReleases].filter(([name]) => !rootDeclared.has(name)));
  if (memberOnly.size > 0 && shouldWriteMinimumReleaseAgeExclude(root, rootPkg) && syncReleaseAgeExclusions(root, memberOnly, dryRun).length > 0) {
    yamlChanged.add('pnpm-workspace.yaml');
  }
  return { pkgChanged, members, updatedFiles: [...(pkgChanged ? ['package.json'] : []), ...members.map(member => `${member}/package.json`), ...yamlChanged] };
}

/**
 * `zhin migrate` step 1b (#1250 retired-package-not-flagged): retired `@zhin.js/*` packages the
 * root or a workspace member declares, and the imports of them in the project's sources, with the
 * edits to make. Nothing is rewritten here — a retired package may export more than its successor
 * took over, so these edits are the user's; `handled` leaves out what {@link migrateConsolePackages}
 * does itself. Returns the number of edits left (dependencies and imports). Like `zhin doctor`, a failing check (an unreadable
 * workspace file, …) is a warning, never the end of the migration: it then returns 0.
 */
export function reportRetiredPackages(
  dir: string,
  log: (line: string) => void = line => console.log(line),
  limits: ProjectRetiredImportScanLimits = {},
  handled?: Pick<ConsolePackageMigration, 'handlesDependency' | 'handlesImport'>,
): number {
  let dependencies: ProjectRetiredDependency[];
  let scan: ProjectRetiredImportScan;
  try {
    dependencies = findProjectRetiredDependencies(dir).filter(hit => !handled?.handlesDependency(hit.manifest, hit.name));
    scan = scanProjectRetiredImports(dir, limits);
  } catch (error) {
    log(chalk.yellow(`  ! 无法检查已并入或停更的 @zhin.js 包：${error instanceof Error ? error.message.split('\n')[0] : String(error)}（可运行 zhin doctor 重试）`));
    return 0;
  }
  const imports = scan.uses.filter(use => !handled?.handlesImport(use));
  const truncated = (): void => { if (scan.truncated) log(chalk.yellow(`  ! ${formatTruncatedScan(scan)}`)); };
  if (dependencies.length === 0 && imports.length === 0) {
    log(chalk.gray('  没有依赖已并入或停更的 @zhin.js 包'));
    truncated();
    return 0;
  }
  for (const hit of dependencies) log(chalk.yellow(`  ! ${formatRetiredDependency(hit)}`));
  if (imports.length > 0) {
    log(chalk.yellow('  要手动改写的 import：'));
    for (const use of imports) log(chalk.cyan(`    ${formatRetiredImport(use)}`));
  }
  if (dependencies.length > 0) {
    log(chalk.gray('  改完 import 后删除上面的依赖并运行 pnpm install；不要用 pnpm.overrides 压住它们拖进的旧版本'));
  }
  truncated();
  return dependencies.length + imports.length;
}

/** The lowest `zhin.js` version the project has once {@link upgradePackageJson} is done. */
function zhinVersionAfterUpgrade(dir: string, pkg: Record<string, any>, includePinned: boolean, lookup: RegistryLookup): string | undefined {
  const specifier = String(pkg.dependencies?.[CORE_PACKAGE] ?? pkg.devDependencies?.[CORE_PACKAGE] ?? '');
  if (isLocalDependencySpecifier(specifier)) {
    try { return fs.readJsonSync(path.join(dir, 'node_modules', CORE_PACKAGE, 'package.json')).version; } catch { return undefined; }
  }
  const latest = lookup(CORE_PACKAGE)?.version;
  if (latest && (!isPinnedSpecifier(specifier) || includePinned) && !isNewerThanRelease(specifier, latest)) return latest;
  try { return semver.minVersion(specifier)?.version; } catch { return undefined; }
}

/** `zhin migrate …` with the options given, for re-running it at the project root. */
function migrateRerunCommand(options: { dryRun?: boolean; install?: boolean; includePinned?: boolean }): string[] {
  return [
    'zhin', 'migrate',
    ...(options.dryRun ? ['--dry-run'] : []),
    ...(options.install === false ? ['--no-install'] : []),
    ...(options.includePinned ? ['--include-pinned'] : []),
  ];
}

export const migrateCommand = new Command('migrate')
  .description('升级项目依赖、scripts 与目录结构；v1 配置（缺少 configVersion: 2）请用 zhin migrate instances')
  .option('--dry-run', '仅打印将要执行的操作，不写入文件也不安装依赖', false)
  .option('--no-install', '跳过最后一步依赖安装')
  .option('--include-pinned', '把精确版本等已锁定的 zhin 依赖也升级到 registry 最新版本（精确版本保持精确；默认保留）', false)
  .addHelpText('after', `
配置格式迁移 / Config format migration (configVersion 2):
  启动报 "configVersion must be 2" 或检测到 v1 配置时，先停止 Bot，再运行：
    zhin migrate instances            预览改动，不写文件 / preview only
    zhin migrate instances --apply    应用并自动备份 / apply with automatic backup
  文档 / Docs: ${CONFIG_V2_MIGRATION_DOCS_URL}

注意：zhin runtime migrate [phase] 是旧插件能力代码迁移（extract/cutover），与配置版本无关。
Note: "zhin runtime migrate" migrates legacy plugin capability code, not the config version.`)
  .action(async (options) => {
    console.log('');
    console.log(chalk.bold.cyan('  Zhin 项目升级 (migrate)'));
    console.log('');

    // #1250 cli-install-no-project-check: from a sub-directory (e.g. a local plugin package that
    // depends on zhin.js) migrate rewrote that package as a project; only the project root counts.
    const command = migrateRerunCommand(options);
    const project = requireProjectRoot(cwd, { command });
    // A legacy project that only declares the old `zhin` package (no project root by the shared
    // rule anywhere up the tree) is still migrated, but only at its top: a package below another
    // one that declares zhin / zhin.js (a local plugin) is refused like any sub-directory.
    const legacyProject = !project.ok && isZhinProject(cwd) && locateProjectRoot(cwd) === undefined;
    const legacyParent = legacyProject ? enclosingZhinPackage(cwd) : undefined;
    if (!project.ok && (!legacyProject || legacyParent)) {
      logger.error(legacyParent
        ? `当前目录不是项目根：项目根在 ${legacyParent}，请在那里运行：${rerunAtRoot(legacyParent, command)}`
        : project.message);
      process.exitCode = 1;
      return;
    }

    if (!isZhinProject(cwd)) {
      logger.error('当前目录不是 Zhin 项目（package.json 中未找到 zhin.js 依赖）');
      process.exit(1);
    }

    const pkgPath = path.join(cwd, 'package.json');
    const dryRun = !!options.dryRun;
    const runInstallAfter = options.install !== false;
    const installCommand = runInstallAfter ? resolveMigrationInstallCommand(cwd) : undefined;
    if (runInstallAfter && !installCommand) {
      process.exitCode = 1;
      return;
    }

    if (dryRun) {
      console.log(chalk.yellow('  [dry-run 模式] 以下变更不会实际写入'));
      console.log('');
    }

    // 0. #1250 migrate-runs-installed-old-cli: the migration rules ship with the CLI. `npx zhin migrate`
    //    runs the project's installed CLI; an older one rewrites the project by its older rules.
    // One registry lookup for the whole run: the CLI check and the upgrade ask for the same releases.
    const lookup = cachedRegistryLookup(npmRegistryLookup);
    const freshness = checkCliFreshness({ lookup });
    // #1250 b116 M3: a warning, never a stop — dry-run and a real run both continue.
    if (freshness.status === 'outdated') {
      for (const line of formatOutdatedCliAdvice(freshness)) console.log(chalk.yellow.bold(line));
      console.log('');
    } else if (freshness.status === 'unknown') {
      console.log(chalk.gray(`  · 无法从 registry 查询 @zhin.js/cli 的最新版本，按当前 CLI${freshness.running ? ` ${freshness.running}` : ''} 的迁移规则继续`));
      console.log('');
    }

    // 0b. 旧脚手架写进项目的 Console 包（已并入 @zhin.js/console）：整包搬迁，可以自动改完。
    //     在升级之前做，新依赖随下面一起升级。
    //     锁定的旧版 zhin.js 仍要用旧包，这时不改。
    const rootManifest = fs.readJsonSync(pkgPath);
    const zhinVersion = zhinVersionAfterUpgrade(cwd, rootManifest, !!options.includePinned, lookup);
    const consolePackages = !supportsConsoleFeatures(zhinVersion) ? keepConsolePackages() : migrateConsolePackages(cwd, {
      dryRun,
      consoleRange: () => {
        // A zhin.js that stays where it is pins its own console: any other version would be a second copy.
        const pinned = zhinVersion === lookup(CORE_PACKAGE)?.version ? undefined : lookup(CORE_PACKAGE, zhinVersion)?.dependencies?.['@zhin.js/console'];
        if (pinned) return pinned;
        const release = lookup('@zhin.js/console');
        return release ? `^${release.version}` : withScaffoldVersionRanges({ '@zhin.js/console': 'latest' })['@zhin.js/console']!;
      },
    });
    if (findRetiredDependencies(rootManifest).some(hit => consolePackages.changes.length === 0 && consolePackages.handlesDependency('package.json', hit.name))) {
      console.log(chalk.gray('  · 项目锁定的 zhin.js 版本仍使用 @zhin.js/console-contract、page、layout，保留不变；升级 zhin.js 后再运行 zhin migrate'));
      console.log('');
    }
    if (consolePackages.changes.length > 0) {
      console.log(chalk.bold.blue('改用 @zhin.js/console（原 @zhin.js/console-contract、page、layout）'));
      for (const change of consolePackages.changes) console.log(chalk.cyan(dryRun ? `  [dry-run] ${change}` : `  · ${change}`));
      console.log('');
    }

    // 1. 升级 package.json：先升级根目录（overrides 与 minimumReleaseAgeExclude 只按根目录自己的
    //    目标版本），再升级工作区里的包（共用同一次 registry 查询；根目录保留的包，成员也保留）。
    console.log(chalk.bold.blue('1. 升级依赖与 scripts'));
    const { updatedFiles } = upgradeProjectDependencies(cwd, { dryRun, includePinned: !!options.includePinned, lookup, replaced: consolePackages.handlesDependency });
    if (updatedFiles.length > 0 && !dryRun) {
      console.log(chalk.green(`  ✓ ${updatedFiles.join('、')} 已更新`));
    } else if (dryRun && collectZhinDeps(fs.readJsonSync(pkgPath)).length > 0) {
      console.log(chalk.gray('  (见上方 [dry-run] 变更)'));
    }
    console.log('');

    // 1b. 其余已并入或停更的 @zhin.js 包：只列出改法，不改源码
    console.log(chalk.bold.blue('1b. 已停更的 Zhin 包'));
    const manualEdits = reportRetiredPackages(cwd, undefined, {}, consolePackages);
    console.log('');

    // 2. 目录结构：只补当前脚手架也会创建的目录
    console.log(chalk.bold.blue('2. 检查目录结构'));
    if (ensureDirs(cwd, dryRun) === 0) console.log(chalk.gray('  目录结构已与当前脚手架一致'));
    console.log('');

    // 3. AI 引导文件：只有使用 AI 的项目才需要
    const usesAi = await projectUsesAi(cwd, fs.readJsonSync(pkgPath));
    console.log(chalk.bold.blue('3. AI 引导文件（SOUL.md / TOOLS.md / AGENTS.md）'));
    const bootstrapCount = upgradeBootstrapFiles(cwd, dryRun, usesAi);
    if (bootstrapCount === 0) {
      console.log(chalk.gray(usesAi ? '  无需更新' : '  项目未启用 AI，不需要引导文件'));
    }
    console.log('');

    // 4. 安装依赖，并核对实际安装的版本
    let installFailed = false;
    let versionsBehind = false;
    if (installCommand) {
      console.log(chalk.bold.blue('4. 安装依赖'));
      const declared = declaredZhinDependencies(fs.readJsonSync(pkgPath));
      const before = snapshotInstalledVersions(cwd, Object.keys(declared));
      const ok = runInstall(cwd, dryRun, installCommand);
      console.log('');
      if (!dryRun) {
        installFailed = !ok;
        versionsBehind = reportInstalledVersions(cwd, fs.readJsonSync(pkgPath), declared, before);
      }
    }

    if (installFailed || versionsBehind) {
      process.exitCode = 1;
      console.log(chalk.bold.red(versionsBehind
        ? '✗ 迁移未完成：package.json 已更新，但上面标 ✗ 的包没有装上声明的版本（原因见各行说明）'
        : '✗ 迁移未完成：依赖安装失败，请按上方 pnpm 输出修复后在项目目录运行 pnpm install'));
      console.log('');
      return;
    }

    const legacy = await detectLegacyConfig(cwd);
    const remaining = [
      ...(manualEdits > 0 ? [`「已停更的 Zhin 包」列出的 ${manualEdits} 处要手动改`] : []),
      ...(legacy.legacy ? ['配置还要转换为 v2'] : []),
    ].join('；');
    if (dryRun) console.log(chalk.bold.yellow('dry-run 结束：未写入任何文件，也未安装依赖。'));
    else if (remaining) {
      process.exitCode = 1;
      console.log(chalk.bold.red(`✗ 迁移未完成：${remaining}。改完再启动`));
    } else console.log(chalk.bold.green(runInstallAfter ? '✅ 迁移完成' : '✅ 文件已迁移；依赖还没有安装，启动前先安装'));
    console.log('');
    if (legacy.legacy) {
      // This command never rewrites config files; point to the dedicated converter.
      console.log(chalk.yellow('配置仍是 v1 格式，新版 Runtime 会拒绝启动。先停止 Bot，再运行：'));
      console.log(chalk.cyan('  zhin migrate instances') + chalk.gray('          预览改动'));
      console.log(chalk.cyan('  zhin migrate instances --apply') + chalk.gray('  应用（自动备份）'));
      console.log(chalk.gray(`  ${CONFIG_V2_MIGRATION_DOCS_URL}`));
      console.log('');
    }
    console.log(chalk.gray('下一步：'));
    console.log(chalk.cyan('  zhin doctor') + chalk.gray('  检查项目健康状况'));
    console.log(chalk.cyan('  pnpm dev') + chalk.gray('     启动开发模式'));
    console.log('');
  });

// Explicit declaration conversion never invokes the general dependency upgrader.
migrateCommand.addCommand(new Command('instances')
  .description('离线转换旧实例声明为 configVersion: 2（默认仅预览）')
  .option('--apply', '确认 Bot 已停止后写入，保留原文备份与恢复日志')
  .option('--dry-run', '只检查并列出转换计划（默认）')
  .option('--recover <action>', '恢复未完成转换：continue 或 rollback')
  .option('--lifecycle-file <path>', '显式指定旧停用状态文件（绝对路径）')
  .option('--json', '以 JSON 输出迁移计划（仅含摘要，不含配置值）')
  .action(async (options: { apply?: boolean; dryRun?: boolean; recover?: string; lifecycleFile?: string; json?: boolean }) => {
    const root = process.cwd();
    const dryRun = options.dryRun || migrateCommand.opts().dryRun;
    if (options.apply && dryRun) throw new Error('--apply and --dry-run cannot be combined');
    if (options.recover) {
      if (options.apply || dryRun || options.lifecycleFile) throw new Error('--recover cannot be combined with plan/apply flags');
      if (options.recover !== 'continue' && options.recover !== 'rollback') throw new Error('--recover must be continue or rollback');
      await recoverInstanceDeclarationMigration(root, options.recover);
      console.log(`Instance declaration recovery ${options.recover} completed. Backups remain in .zhin/instance-declarations-migration.`);
      return;
    }
    const plan = await planInstanceDeclarationMigration(root, { lifecycleFile: options.lifecycleFile });
    if (options.json) {
      console.log(JSON.stringify({
        mode: options.apply ? 'apply' : 'dry-run',
        instances: plan.instances,
        files: plan.files.map(file => ({ path: file.path, before: file.before.digest, after: file.after.digest })),
        pendingChecks: plan.pendingChecks,
      }, null, 2));
    } else {
      console.log(formatInstanceMigrationPreview(plan, { mode: options.apply ? 'apply' : 'dry-run' }));
    }
    if (options.apply) {
      const result = await applyInstanceDeclarationMigration(plan);
      console.log(`Migration applied. Backup / 备份: ${result.backupDirectory}`);
      console.log('Restore / 恢复: zhin migrate instances --recover rollback');
      console.log(`  (or copy the files listed in ${join(result.backupDirectory, 'manifest.json')} back to their original paths)`);
      console.log('Next / 下一步: zhin config check, then start the Bot again.');
    } else {
      console.log('dry-run: no files changed. 未写入任何文件。Stop the Bot, review the plan, then run: zhin migrate instances --apply');
    }
  }));


migrateCommand.addCommand(
  new Command('inference')
    .description('离线预览、迁移旧 AI 资源与 Session；不加载 .env 或启动 Bot')
    .option('--output <file>', '预览输出文件（包含密封源证明，不含明文凭据）')
    .option('--mapping <file>', '明确选择官方 Driver、协议与模型能力的 JSON 映射')
    .option('--sessions-only', '只将明确选中的旧 Session 绑定到现有 Profile；不加载 Driver 或凭据')
    .option('--state-snapshot <file>', '非 SQLite 数据库的显式旧元数据快照')
    .option('--database-config <file>', '离线数据库连接 JSON，不加载 .env')
    .option('--apply <file>', '应用已审查的预览；未知结果只查原操作回执')
    .option('--finalize <file>', '数据迁移确认后显式切换启动文件，保留原文备份')
    .option('--maintenance', '确认 Bot 已停止并处于维护期')
    .option('--backup-confirmed', '确认已备份原配置、数据库与加密主密钥')
    .option('--with-credentials', '授权读取预览列出的旧凭据并按原 owner 重封装')
    .action(
      async (options: {
        output?: string;
        mapping?: string;
        sessionsOnly?: boolean;
        stateSnapshot?: string;
        databaseConfig?: string;
        apply?: string;
        finalize?: string;
        maintenance?: boolean;
        backupConfirmed?: boolean;
        withCredentials?: boolean;
      }) => {
        if (options.apply && options.finalize) throw new Error('Choose apply or finalize');
        if (migrateCommand.opts().dryRun)
          throw new Error(
            'Inference migration does not support --dry-run; use --output for an explicit preview'
          );
        if (options.apply || options.finalize) {
          if (
            options.output ||
            options.mapping ||
            options.stateSnapshot ||
            options.databaseConfig ||
            options.sessionsOnly
          )
            throw new Error(
              'Apply the exact reviewed preview; do not replace its sources or mapping'
            );
          const previewFile = resolve(options.apply ?? options.finalize!);
          const kind: unknown = await fs.readJson(previewFile);
          if (kind && typeof kind === 'object' && 'mode' in kind && kind.mode === 'sessions') {
            if (options.finalize || options.withCredentials)
              throw new Error(
                'Session binding neither finalizes startup files nor imports credentials'
              );
            const sessions = await loadInferenceMigrationModule(
              async () => (await importProjectInstanceCli(process.cwd())).loadInferenceMigrationSessionBindings()
            );
            const preview = await sessions.readSessionBindingsPreview(previewFile);
            if (preview.rootId !== resolve(process.cwd()))
              throw new Error('Migration preview belongs to another project Root');
            const result = await sessions.applySessionBindings({
              preview,
              maintenance: !!options.maintenance,
              backupConfirmed: !!options.backupConfirmed,
            });
            console.log(JSON.stringify(result, null, 2));
            return;
          }
          const migration = await loadInferenceMigrationModule(
            async () => (await importProjectInstanceCli(process.cwd())).loadInferenceMigrationPreview()
          );
          const preview = await migration.readInferenceMigrationPreview(previewFile);
          if (preview.rootId !== resolve(process.cwd()))
            throw new Error('Migration preview belongs to another project Root');
          const writer = await loadInferenceMigrationModule(
            async () => (await importProjectInstanceCli(process.cwd())).loadInferenceMigrationApply()
          );
          const run = options.finalize
            ? writer.finalizeInferenceMigration
            : writer.applyInferenceMigration;
          const result = await run({
            preview,
            maintenance: !!options.maintenance,
            backupConfirmed: !!options.backupConfirmed,
            withCredentials: !!options.withCredentials,
          });
          console.log(JSON.stringify(result, null, 2));
          return;
        }
        if (!options.output)
          throw new Error('Choose --output <preview.json> for a read-only source preview');
        if (options.mapping && /^\.env(?:\.|$)/u.test(path.basename(options.mapping)))
          throw new Error('Dotenv files are not migration mappings');
        let mapping;
        try {
          mapping = options.mapping ? await fs.readJson(resolve(options.mapping)) : undefined;
        } catch {
          throw new Error('Invalid migration mapping JSON');
        }
        const sources = {
          root: process.cwd(),
          ...(options.stateSnapshot ? { stateSnapshot: resolve(options.stateSnapshot) } : {}),
          ...(options.databaseConfig ? { databaseConfig: resolve(options.databaseConfig) } : {}),
        };
        if (options.sessionsOnly) {
          if (!mapping) throw new Error('Choose an explicit Session binding --mapping');
          if (options.withCredentials)
            throw new Error('Session binding does not import credentials');
          const sessions = await loadInferenceMigrationModule(
            async () => (await importProjectInstanceCli(process.cwd())).loadInferenceMigrationSessionBindings()
          );
          const preview = await sessions.previewSessionBindings({ ...sources, mapping });
          await fs.writeFile(resolve(options.output), `${JSON.stringify(preview, null, 2)}\n`, {
            flag: 'wx',
            mode: 0o600,
          });
          console.log(
            JSON.stringify(
              {
                id: preview.id,
                mode: preview.mode,
                output: resolve(options.output),
                stateSource: preview.stateSource,
                targetValidation: preview.targetValidation,
                sessions: preview.sessions.length,
              },
              null,
              2
            )
          );
          return;
        }
        const migration = await loadInferenceMigrationModule(
          async () => (await importProjectInstanceCli(process.cwd())).loadInferenceMigrationPreview()
        );
        const preview = await migration.previewInferenceMigration({
          ...sources,
          ...(mapping ? { mapping } : {}),
        });
        await fs.writeFile(resolve(options.output), `${JSON.stringify(preview, null, 2)}\n`, {
          flag: 'wx',
          mode: 0o600,
        });
        console.log(
          JSON.stringify(
            {
              id: preview.id,
              output: resolve(options.output),
              stateSource: preview.stateSource,
              units: preview.units.map((unit: any) => ({
                id: unit.id,
                ownerId: unit.ownerId,
                blocked: unit.migration.blocked,
              })),
              sessions: preview.sessions.length,
              blocked: preview.blocked,
            },
            null,
            2
          )
        );
      }
    )
);

async function loadInferenceMigrationModule<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND') &&
      error instanceof Error &&
      error.message.includes('@zhin.js/agent')
    ) {
      throw new Error(
        'zhin migrate inference requires @zhin.js/agent to be installed (pnpm add @zhin.js/agent)',
        { cause: error }
      );
    }
    throw error;
  }
}

/**
 * What a Zhin project actually has installed, compared with what its package.json declares (#1250).
 *
 * `zhin migrate` rewrites specifiers and runs the install; whether the install really moved a
 * package is only visible in node_modules. pnpm 11 holds back releases younger than
 * `minimumReleaseAge` (one day by default): a freshly published Zhin release then stays at the old
 * version (`Already up to date`) unless `pnpm-workspace.yaml#minimumReleaseAgeExclude` lists it —
 * the scaffold's install has pnpm write exactly those `name@version` entries.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import chalk from 'chalk';
import { Document, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { pnpmReadsReleaseAge } from '@zhin.js/plugin-runtime';
import { semver } from '../plugin-check/semver.js';

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/** `zhin.js` and `@zhin.js/*`: the packages migrate upgrades and doctor compares. */
export function isZhinPackage(name: string): boolean {
  return name === 'zhin.js' || name.startsWith('@zhin.js/');
}

/** The version in `node_modules/<name>/package.json` (the project's own copy), or undefined. */
export function readInstalledPackageVersion(dir: string, name: string): string | undefined {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', name, 'package.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

/** Declared Zhin dependencies (`dependencies` and `devDependencies`) with their specifiers. */
export function declaredZhinDependencies(pkg: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of ['devDependencies', 'dependencies'] as const) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (isZhinPackage(name) && typeof spec === 'string') out[name] = spec;
    }
  }
  return out;
}

export function snapshotInstalledVersions(dir: string, names: Iterable<string>): Map<string, string | undefined> {
  const snapshot = new Map<string, string | undefined>();
  for (const name of names) snapshot.set(name, readInstalledPackageVersion(dir, name));
  return snapshot;
}

/** Whether `installed` satisfies `declared`; undefined when the specifier is not a semver range (link:, workspace:, a dist-tag…). */
export function installedSatisfies(installed: string, declared: string): boolean | undefined {
  if (semver.validRange(declared) === null) return undefined;
  return semver.satisfies(installed, declared, { includePrerelease: true });
}

export interface InstalledVersionRow {
  readonly name: string;
  readonly declared: string;
  readonly before?: string;
  readonly after?: string;
  /** `missing`: not in node_modules; `mismatch`: installed outside the declared range; `ok`; `unchecked`: not a semver range. */
  readonly status: 'ok' | 'mismatch' | 'missing' | 'unchecked';
}

export function compareInstalledVersions(
  dir: string,
  declared: Readonly<Record<string, string>>,
  before: ReadonlyMap<string, string | undefined> = new Map(),
): InstalledVersionRow[] {
  return Object.entries(declared).map(([name, spec]) => {
    const after = readInstalledPackageVersion(dir, name);
    let status: InstalledVersionRow['status'];
    if (after === undefined) status = 'missing';
    else {
      const satisfied = installedSatisfies(after, spec);
      status = satisfied === undefined ? 'unchecked' : satisfied ? 'ok' : 'mismatch';
    }
    return { name, declared: spec, before: before.get(name), after, status };
  });
}

function readWorkspace(dir: string): Document | undefined {
  const file = path.join(dir, WORKSPACE_FILE);
  if (!fs.existsSync(file)) return new Document({});
  const doc = parseDocument(fs.readFileSync(file, 'utf8'));
  if (doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents))) return undefined;
  return doc;
}

function excludeEntries(doc: Document): string[] {
  const list = doc.get('minimumReleaseAgeExclude');
  return isSeq(list) ? list.items.map(item => String(isScalar(item) ? item.value : item)) : [];
}

/** An exclusion entry (`name`, `name@version`, `@scope/*`, `prefix*`) that covers `name@version`. */
function excludes(entry: string, name: string, version: string): boolean {
  const at = entry.lastIndexOf('@');
  const [pattern, versions] = at > 0 ? [entry.slice(0, at), entry.slice(at + 1)] : [entry, undefined];
  const nameMatches = pattern.includes('*')
    ? new RegExp(`^${pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\/]/gu, '\\$&')).join('.*')}$`, 'u').test(name)
    : pattern === name;
  if (!nameMatches) return false;
  return versions === undefined || versions.split('||').map(v => v.trim()).includes(version);
}

/**
 * Appends `name@version` entries to `pnpm-workspace.yaml#minimumReleaseAgeExclude` for the Zhin
 * releases migrate upgrades to — the form pnpm writes into a freshly scaffolded project — so pnpm 11
 * installs a release published less than `minimumReleaseAge` ago instead of keeping the old one.
 * Entries that already cover a release (a bare name, a pattern or the same version) are kept as
 * they are; a project without `pnpm-workspace.yaml` is left alone. Returns the entries added (printed; written unless `dryRun`).
 */
export function syncReleaseAgeExclusions(dir: string, releases: ReadonlyMap<string, string>, dryRun: boolean): string[] {
  // Only an existing workspace file is edited: a plain package (a plugin) does not get one for this.
  if (releases.size === 0 || !fs.existsSync(path.join(dir, WORKSPACE_FILE))) return [];
  const doc = readWorkspace(dir);
  if (!doc) return [];
  const existing = excludeEntries(doc);
  const added: string[] = [];
  for (const [name, version] of [...releases].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isZhinPackage(name) || existing.some(entry => excludes(entry, name, version))) continue;
    added.push(`${name}@${version}`);
  }
  if (added.length === 0) return [];
  for (const entry of added) {
    console.log(chalk.cyan(`  ${dryRun ? '[dry-run]' : '·'} ${WORKSPACE_FILE} minimumReleaseAgeExclude: + ${entry}`));
  }
  if (!dryRun) {
    const list = doc.get('minimumReleaseAgeExclude');
    if (isSeq(list)) for (const entry of added) list.add(doc.createNode(entry));
    else doc.set('minimumReleaseAgeExclude', doc.createNode(added));
    fs.writeFileSync(path.join(dir, WORKSPACE_FILE), doc.toString({ lineWidth: 0 }));
  }
  return added;
}

/**
 * A `name@<exact version>` entry for a Zhin package — the only form `zhin migrate` writes (older
 * CLIs, 1.9.x, wrote the same). Bare names, patterns, ranges and other packages are the user's own.
 */
function isZhinPinnedExclusion(entry: string): boolean {
  const at = entry.lastIndexOf('@');
  if (at <= 0) return false;
  const name = entry.slice(0, at);
  return isZhinPackage(name) && !name.includes('*') && semver.valid(entry.slice(at + 1)) !== null;
}

/**
 * #1250 migrate-runs-installed-old-cli: removes the Zhin `name@version` entries from
 * `pnpm-workspace.yaml#minimumReleaseAgeExclude` of a project where pnpm's release-age gate does not
 * apply (no `minimumReleaseAge`, or 0, under the pnpm the project pins). Older CLIs wrote them even
 * there; today's migrate does not, so they are dead entries left over from an earlier migration.
 * Every other entry (bare names, patterns, other packages) stays; an emptied list is removed.
 * Returns the removed entries (printed; written unless `dryRun`).
 */
export function pruneReleaseAgeExclusions(dir: string, dryRun: boolean): string[] {
  if (!fs.existsSync(path.join(dir, WORKSPACE_FILE))) return [];
  const doc = readWorkspace(dir);
  const list = doc?.get('minimumReleaseAgeExclude');
  if (!doc || !isSeq(list)) return [];
  const removed: string[] = [];
  const kept = list.items.filter((item) => {
    const entry = isScalar(item) && typeof item.value === 'string' ? item.value : undefined;
    if (entry === undefined || !isZhinPinnedExclusion(entry)) return true;
    removed.push(entry);
    return false;
  });
  if (removed.length === 0) return [];
  for (const entry of removed) {
    console.log(chalk.cyan(`  ${dryRun ? '[dry-run]' : '·'} ${WORKSPACE_FILE} minimumReleaseAgeExclude: - ${entry}（未启用 minimumReleaseAge，旧版 zhin migrate 多写的条目）`));
  }
  if (!dryRun) {
    if (kept.length > 0) list.items = kept;
    else doc.delete('minimumReleaseAgeExclude');
    fs.writeFileSync(path.join(dir, WORKSPACE_FILE), doc.toString({ lineWidth: 0 }));
  }
  return removed;
}

/** Where the project sets `minimumReleaseAge` and to what (minutes). */
export interface ConfiguredReleaseAge {
  readonly minutes: number;
  /** `pnpm-workspace.yaml`, `.npmrc` or `package.json pnpm.minimumReleaseAge`. */
  readonly source: string;
}

/** `minimum-release-age` / `minimumReleaseAge` of an `.npmrc` text (the last assignment wins). */
function npmrcReleaseAge(text: string): number | undefined {
  let value: number | undefined;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const match = /^(minimum-release-age|minimumReleaseAge)\s*=\s*(.*)$/u.exec(line);
    if (match) value = Number(match[2]!.trim().replace(/^['"]|['"]$/gu, ''));
  }
  return value;
}

/**
 * The project's own `minimumReleaseAge`, from the places the project's pnpm reads it.
 * pnpm 11+ (major >= 11) reads settings only from `pnpm-workspace.yaml` (and the user-level
 * `config.yaml`): `.npmrc` carries only auth, registry, TLS and proxy settings and the
 * `package.json` `pnpm` field is ignored, so neither counts there. pnpm 10 and earlier, or an
 * unknown version, also read the project `.npmrc` (`minimum-release-age`) and `package.json#pnpm`.
 * A pnpm before 10.16 reads none of them (`pnpmReadsReleaseAge`). `pnpm` is a version (`10.15.1`)
 * or a major. Undefined when none sets a number (user-level and global pnpm settings are not read).
 */
export function configuredReleaseAge(dir: string, pkg: Record<string, any> = {}, pnpm?: number | string): ConfiguredReleaseAge | undefined {
  if (pnpmReadsReleaseAge(pnpm) === false) return undefined;
  const pnpmMajor = pnpmMajorOf(pnpm);
  const doc = readWorkspace(dir);
  const fromWorkspace = doc ? doc.get('minimumReleaseAge') : undefined;
  if (fromWorkspace !== undefined && fromWorkspace !== null && Number.isFinite(Number(fromWorkspace))) {
    return { minutes: Number(fromWorkspace), source: WORKSPACE_FILE };
  }
  if ((pnpmMajor ?? 0) >= 11) return undefined;
  try {
    const fromNpmrc = npmrcReleaseAge(fs.readFileSync(path.join(dir, '.npmrc'), 'utf8'));
    if (fromNpmrc !== undefined && Number.isFinite(fromNpmrc)) return { minutes: fromNpmrc, source: '.npmrc' };
  } catch { /* no .npmrc */ }
  const fromPackage = pkg.pnpm?.minimumReleaseAge;
  if (fromPackage !== undefined && fromPackage !== null && Number.isFinite(Number(fromPackage))) {
    return { minutes: Number(fromPackage), source: 'package.json pnpm.minimumReleaseAge' };
  }
  return undefined;
}

/**
 * Whether pnpm holds back fresh releases in this project: a configured `minimumReleaseAge` above 0
 * decides (read as the pnpm version or major `pnpm` reads it, see `configuredReleaseAge`); without
 * one, only pnpm 11+ (whose default is one day) does — `pnpm` undefined (pnpm not found) counts as no gate.
 */
export function releaseAgeGateApplies(dir: string, pkg: Record<string, any>, pnpm: number | string | undefined): boolean {
  const configured = configuredReleaseAge(dir, pkg, pnpm);
  return configured ? configured.minutes > 0 : (pnpmMajorOf(pnpm) ?? 0) >= 11;
}

/** The major of a pnpm version (`10.15.1`, `v9`) or major number; undefined when unknown. */
function pnpmMajorOf(pnpm: number | string | undefined): number | undefined {
  if (pnpm === undefined) return undefined;
  const major = Number.parseInt(String(pnpm).trim().replace(/^v/u, ''), 10);
  return Number.isFinite(major) ? major : undefined;
}

/**
 * Whether pnpm may hold back fresh releases wherever this project installs — the question
 * `zhin migrate` asks before writing `minimumReleaseAgeExclude`. `pinned` is the pnpm version (or
 * major) `packageManager` pins: with a pin, see `releaseAgeGateApplies`. Without one, the pnpm of a
 * deployment or CI may be 11 (default one-day gate, `pnpm-workspace.yaml` only) even when the local
 * one is 10, so the gate counts as applying when it would under pnpm 11 or under pnpm 10: only a
 * `pnpm-workspace.yaml` `minimumReleaseAge` of 0 (read by both) rules it out. A needless exclusion
 * is a dead entry; a missing one keeps the old release installed.
 */
export function releaseAgeGateMayApply(dir: string, pkg: Record<string, any>, pinned: number | string | undefined): boolean {
  if (pinned !== undefined) return releaseAgeGateApplies(dir, pkg, pinned);
  return releaseAgeGateApplies(dir, pkg, 11) || releaseAgeGateApplies(dir, pkg, 10);
}

/**
 * The pnpm version `packageManager` pins (`pnpm@10.15.1` → `10.15.1`, `pnpm@9` → `9`); undefined
 * without a pin, or when the pin cannot tell whether pnpm reads `minimumReleaseAge` (`pnpm@latest`,
 * `pnpm@10`), so callers ask the local pnpm as for an unpinned project — the same rule as
 * `readProjectReleaseCooldown`.
 */
export function pinnedPnpmVersion(pkg: Record<string, any>): string | undefined {
  const pinned = /^pnpm@(v?\d+(?:\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?)?)(?:\+[0-9A-Za-z.-]+)?$/u.exec(String(pkg.packageManager ?? '').trim());
  const version = pinned?.[1];
  return version !== undefined && pnpmReadsReleaseAge(version) !== undefined ? version : undefined;
}

/**
 * The pnpm that installs this project, as far as the release cooldown cares: a deciding pin
 * ({@link pinnedPnpmVersion}), else the local pnpm — unless `packageManager` pins another major
 * (`pnpm@10` under a local pnpm 9 or 11), where Corepack installs with the pinned major. Same rule as
 * `readProjectReleaseCooldown`.
 */
export function installingPnpmVersion(pkg: Record<string, any>, local: () => string | undefined): string | undefined {
  const pinned = pinnedPnpmVersion(pkg);
  if (pinned !== undefined) return pinned;
  const pinMajor = /^pnpm@v?(\d+)(?:[.+-]|$)/u.exec(String(pkg.packageManager ?? '').trim())?.[1];
  const version = local();
  if (pinMajor === undefined) return version;
  const localMajor = version === undefined ? undefined : /^v?(\d+)/u.exec(version.trim())?.[1];
  return localMajor === pinMajor ? version : pinMajor;
}

/** pnpm version on PATH (`10.15.1`; undefined when pnpm is unavailable). */
export function detectPnpmVersion(dir: string, timeoutMs = 15_000): string | undefined {
  try {
    const output = execFileSync('pnpm', ['--version'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.max(1, timeoutMs), shell: process.platform === 'win32' });
    const version = output.trim();
    return /^\d+/u.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/** pnpm major version on PATH (undefined when pnpm is unavailable). */
export function detectPnpmMajor(dir: string, timeoutMs = 15_000): number | undefined {
  return pnpmMajorOf(detectPnpmVersion(dir, timeoutMs));
}

/**
 * Why a declared Zhin release did not install, as a Chinese sentence. `pnpm` (version or major) decides whether
 * the release-age gate applies (pnpm 11 enables it by default; earlier releases only when
 * `minimumReleaseAge` is configured).
 */
export function explainVersionMismatch(dir: string, pkg: Record<string, any>, row: InstalledVersionRow, pnpm: number | string | undefined): string {
  const override = pkg.pnpm?.overrides?.[row.name] ?? pkg.overrides?.[row.name] ?? pkg.resolutions?.[row.name];
  if (typeof override === 'string') {
    return `package.json 的 overrides 把 ${row.name} 固定为 ${override}，与声明的 ${row.declared} 冲突：改为相同范围或删除该 override，再运行 pnpm install`;
  }
  if (releaseAgeGateApplies(dir, pkg, pnpm)) {
    return `pnpm 的 minimumReleaseAge（新发布版本的冷却期，pnpm 11 默认 1 天）可能拦下了 ${row.name} 的新版本：在 ${WORKSPACE_FILE} 的 minimumReleaseAgeExclude 中加入 "${row.name}@<版本>"（zhin migrate 会自动补齐），或等冷却期过后再运行 pnpm install`;
  }
  return `pnpm install 没有把 ${row.name} 更新到声明的 ${row.declared}：检查上方 pnpm 输出（lockfile、registry 镜像同步），然后运行 pnpm install`;
}

/** `before → after` table lines for migrate's result (Chinese). */
export function formatInstalledVersionRows(rows: readonly InstalledVersionRow[]): string[] {
  return rows.map(row => {
    const before = row.before ?? '未安装';
    const after = row.after ?? '未安装';
    const change = before === after ? `${after}（未变化）` : `${before} → ${after}`;
    const mark = row.status === 'ok' || row.status === 'unchecked' ? chalk.green('✓') : chalk.red('✗');
    return `  ${mark} ${row.name}: ${change}  （声明 ${row.declared}）`;
  });
}

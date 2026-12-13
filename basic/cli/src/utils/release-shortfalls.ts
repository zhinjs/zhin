/**
 * #1250 release-cooldown-invisible: after `zhin install` / `zhin update`, the packages that did not
 * reach their target version, and whether pnpm's release cooldown (`minimumReleaseAge`) explains it.
 *
 * - `install name`: against the registry's `latest` dist-tag (not the range pnpm wrote, which
 *   follows the held-back release); `install name@1.2.3` / `name@next`: against that version / tag;
 *   `install name@^1`: against the newest release in that range.
 * - `update name…`: each named package where it is declared — the root, else the workspace members
 *   that declare it (the lowest installed copy; a member without its own copy resolves the root's
 *   hoisted one, as Node does); `name@x.y.z` against that version, a
 *   bare name against `latest` when the declared range allows it, else the newest in-range release
 *   not above `latest`.
 * - `update` (all dependencies): the root's declared Zhin packages (`zhin.js`, `@zhin.js/*`) the same
 *   way — the packages the cooldown matters for, with a bounded number of registry queries.
 *
 * Aliases (`npm:real@^1`), `workspace:`, `link:`, git and other non-registry specifiers are never
 * looked up. The whole check has a deadline and ends at once when the registry cannot be reached.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readProjectReleaseCooldown, type Locale, type ProjectReleaseCooldown } from '@zhin.js/plugin-runtime';
import {
  DEFAULT_RELEASE_CHECK_DEADLINE_MS,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  npmRegistryReleaseLookup,
  releaseCheckProgress,
  releaseShortfallHeader,
  type RegistryReleaseInfo,
  type RegistryReleaseLookup,
  type ReleaseCheckItem,
  type ReleaseShortfall,
} from '@zhin.js/scaffold-wizard';
import { semver } from '../plugin-check/semver.js';
import { projectDisplayLocale } from './cli-locale.js';
import { isExactVersionSpecifier, isNonRegistrySpecifier } from './dependency-specifiers.js';
import { detectPnpmVersion, isZhinPackage, readInstalledPackageVersion } from './installed-versions.js';
import { listWorkspacePackageDirs } from './workspace-packages.js';

export type { ReleaseShortfall } from '@zhin.js/scaffold-wizard';

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
const DIST_TAG = /^[A-Za-z][\w.-]*$/u;
/** At most this long for `pnpm --version` when the cooldown depends on the local pnpm. */
const PNPM_VERSION_TIMEOUT_MS = 3_000;

export interface ReleaseCheckRequest {
  readonly operation: 'install' | 'update' | 'uninstall';
  readonly packages: readonly string[] | 'all';
}

export interface ReleaseCheckDeps {
  /** Registry lookup (default `npm view <name> dist-tags time --json` in the project root). */
  readonly lookup?: RegistryReleaseLookup;
  /** The cooldown (default: {@link projectReleaseCooldown}). */
  readonly cooldown?: Pick<ProjectReleaseCooldown, 'minutes' | 'excludes'>;
  readonly now?: () => number;
  /** Whole-check deadline (default 10 s). */
  readonly deadlineMs?: number;
  /** Called once, before the first registry query (not when there is nothing to check). */
  readonly onStart?: () => void;
}

function readManifest(dir: string): Record<string, unknown> | undefined {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, unknown>; } catch { return undefined; }
}

function declaredRanges(manifest: Record<string, unknown> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest?.[field];
    if (!entries || typeof entries !== 'object') continue;
    for (const [name, range] of Object.entries(entries as Record<string, unknown>)) {
      if (typeof range === 'string' && !out.has(name)) out.set(name, range);
    }
  }
  return out;
}

/** A registry semver range or version (`^1.2.0`, `1.2.3`, `>=1 <2`); not an alias, path, git or dist-tag. */
function isRegistryRange(spec: string): boolean {
  return !isNonRegistrySpecifier(spec) && !spec.trim().startsWith('workspace:') && semver.validRange(spec) !== null;
}

/**
 * `name`, `name@1.2.3` (also `=1.2.3` / `v1.2.3`), `name@next`, `name@^1`, `npm:name@^1` → name plus
 * the exact version or dist-tag asked for, or the range asked for. An alias (`name@npm:real@1`)
 * yields `alias: true` and is not checked.
 */
export function splitRequestedSpec(spec: string): { readonly name: string; readonly requested?: string; readonly range?: string; readonly alias?: true } {
  const bare = spec.trim().replace(/^npm:/u, '');
  const atAlias = bare.indexOf('@npm:', 1);
  if (atAlias > 0) return { name: bare.slice(0, atAlias), alias: true };
  const at = bare.lastIndexOf('@');
  if (at <= 0) return { name: bare };
  const name = bare.slice(0, at);
  const wanted = bare.slice(at + 1).trim();
  const exact = wanted.replace(/^=?\s*v?/u, '');
  if (wanted && semver.valid(exact) !== null) return { name, requested: exact };
  if (semver.validRange(wanted) === null && DIST_TAG.test(wanted)) return { name, requested: wanted };
  if (wanted && semver.validRange(wanted) !== null) return { name, range: wanted };
  return { name };
}

/**
 * The project's release cooldown (shared rule, `readProjectReleaseCooldown`); without a
 * `packageManager` pin the local pnpm is asked for its version, for at most `detectTimeoutMs`.
 */
export function projectReleaseCooldown(root: string, pnpmMajor?: number, detectTimeoutMs?: number): ProjectReleaseCooldown {
  return readProjectReleaseCooldown(root, pnpmMajor !== undefined
    ? { pnpmMajor: () => pnpmMajor }
    : { pnpmVersion: () => detectPnpmVersion(root, detectTimeoutMs) });
}

/** {@link projectReleaseCooldown} in minutes. */
export function projectReleaseCooldownMinutes(root: string, pnpmMajor?: number): number {
  return projectReleaseCooldown(root, pnpmMajor).minutes;
}

/** One package to check, with where it is declared (for the range and the installed copy). */
export interface ReleaseCheckEntry extends ReleaseCheckItem {
  /** The declared specifier, when declared. */
  readonly range?: string;
}

/** Where `name` is declared: the root, else every workspace member declaring it, with the specifier. */
function declarers(root: string, name: string, rootDeclared: ReadonlyMap<string, string>, members: () => readonly string[]): Array<{ dir: string; range: string }> {
  const atRoot = rootDeclared.get(name);
  if (atRoot !== undefined) return [{ dir: root, range: atRoot }];
  return members().flatMap((dir) => {
    const range = declaredRanges(readManifest(dir)).get(name);
    return range === undefined ? [] : [{ dir, range }];
  });
}

/**
 * The installed copy of `name` a member resolves: its own `node_modules`, else the root's (hoisted).
 */
function installedFrom(root: string, dir: string, name: string): string | undefined {
  return readInstalledPackageVersion(dir, name) ?? (dir === root ? undefined : readInstalledPackageVersion(root, name));
}

/**
 * Among several declarers of the same package, the one whose installed copy is lowest (the one
 * that can fall short); declarers whose specifier is not a registry range are left out.
 */
function lowestDeclarer(root: string, name: string, found: ReadonlyArray<{ dir: string; range: string }>): { dir: string; range: string; installed: string | undefined } | undefined {
  let best: { dir: string; range: string; installed: string | undefined } | undefined;
  for (const where of found) {
    if (!isRegistryRange(where.range)) continue;
    const installed = installedFrom(root, where.dir, name);
    if (!best || (installed !== undefined && (best.installed === undefined || semver.lt(installed, best.installed)))) best = { ...where, installed };
  }
  return best;
}

/** The entries to check after `request` (see the module comment). */
export function releaseCheckItems(root: string, request: ReleaseCheckRequest): ReleaseCheckEntry[] {
  if (request.operation === 'uninstall') return [];
  const rootDeclared = declaredRanges(readManifest(root));
  let memberDirs: string[] | undefined;
  const members = () => (memberDirs ??= (() => { try { return listWorkspacePackageDirs(root); } catch { return []; } })());
  const items: ReleaseCheckEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: ReleaseCheckEntry): void => {
    if (!entry.name || seen.has(entry.name)) return;
    seen.add(entry.name);
    items.push(entry);
  };
  if (request.packages === 'all') {
    for (const [name, range] of rootDeclared) {
      if (isZhinPackage(name) && isRegistryRange(range)) push({ name, installed: readInstalledPackageVersion(root, name), range });
    }
    return items;
  }
  for (const spec of request.packages) {
    const split = splitRequestedSpec(spec);
    if (split.alias) continue;
    const found = declarers(root, split.name, rootDeclared, members);
    const where = lowestDeclarer(root, split.name, found);
    // A declared alias / link / workspace package is not the registry package of that name.
    if (found.length > 0 && !where) continue;
    if (request.operation === 'install') {
      // `install name@^1`: the newest release in that range; a bare name: `latest` whatever was declared.
      push({
        name: split.name,
        installed: where?.installed ?? readInstalledPackageVersion(root, split.name),
        ...(split.requested ? { requested: split.requested } : split.range ? { range: split.range } : { latest: true as const }),
      });
      continue;
    }
    // update: only what the project declares (an exact request of an undeclared name is installed at the root).
    if (!where && !split.requested) continue;
    push({
      name: split.name,
      installed: where ? where.installed : readInstalledPackageVersion(root, split.name),
      ...(split.requested ? { requested: split.requested } : {}),
      ...(split.range ? { range: split.range } : where ? { range: where.range } : {}),
    });
  }
  return items;
}

/**
 * The target of a declared package for `update`: `latest` when the range allows it, else the
 * newest release in range that is not above `latest`.
 */
function rangeTarget(entries: readonly ReleaseCheckEntry[]) {
  const ranges = new Map(entries.flatMap(entry => (entry.range === undefined ? [] : [[entry.name, entry.range] as const])));
  return (item: ReleaseCheckItem, info: RegistryReleaseInfo): string | undefined => {
    const latest = info.tags.latest;
    if (!latest || semver.valid(latest) === null) return undefined;
    const range = ranges.get(item.name);
    if (range === undefined) return latest;
    if (!isRegistryRange(range)) return undefined;
    if (semver.satisfies(latest, range)) return latest;
    // Prereleases stay candidates: `satisfies` admits them only for a range that asks for one.
    const candidates = Object.keys(info.time).filter(version => semver.valid(version) !== null && !semver.gt(version, latest));
    return semver.maxSatisfying(candidates, range) ?? undefined;
  };
}

/** The shortfalls after `request` ran in `root`; [] when nothing fell short or the registry cannot say. */
export async function checkReleaseShortfalls(root: string, request: ReleaseCheckRequest, deps: ReleaseCheckDeps = {}): Promise<ReleaseShortfall[]> {
  try {
    const items = releaseCheckItems(root, request).filter(item => item.installed !== undefined);
    if (items.length === 0) return [];
    deps.onStart?.();
    // Asking the local pnpm for its version counts against the whole-check deadline.
    const started = Date.now();
    const total = deps.deadlineMs ?? DEFAULT_RELEASE_CHECK_DEADLINE_MS;
    const cooldown = deps.cooldown ?? projectReleaseCooldown(root, undefined, Math.min(PNPM_VERSION_TIMEOUT_MS, total));
    const deadlineMs = total - (Date.now() - started);
    if (deadlineMs <= 0) return [];
    return await findReleaseShortfalls(items, {
      lookup: deps.lookup ?? npmRegistryReleaseLookup(root),
      cooldownMinutes: cooldown.minutes,
      excludes: cooldown.excludes,
      resolveTarget: rangeTarget(items),
      ...(deps.now ? { now: deps.now } : {}),
      deadlineMs,
    });
  } catch {
    return [];
  }
}

export interface ReleaseShortfallFormat {
  readonly gatewayRunning?: boolean;
  readonly now?: () => number;
}

/** Header plus one indented line per shortfall; exact-version declarations get `--include-pinned`. */
export function releaseShortfallLines(root: string, rows: readonly ReleaseShortfall[], locale: Locale, format: ReleaseShortfallFormat = {}): string[] {
  if (rows.length === 0) return [];
  const declared = declaredRanges(readManifest(root));
  const pinned = (name: string) => { const spec = declared.get(name); return spec !== undefined && isExactVersionSpecifier(spec); };
  return [
    releaseShortfallHeader(rows.length, locale),
    ...formatReleaseShortfalls(rows, locale, { pinned, ...(format.gatewayRunning ? { gatewayRunning: true } : {}), ...(format.now ? { now: format.now } : {}) }).map(line => `  - ${line}`),
  ];
}

/** What a finished check hands to the transaction renderer. */
export interface ProjectReleaseCheckResult {
  readonly shortfalls: readonly ReleaseShortfall[];
  readonly locale: Locale;
  /** Header and detail lines (empty without shortfalls). */
  readonly lines: readonly string[];
}

/**
 * The `releaseCheck` of `runPackageOperationViaGateway` / `runPackageOperationDirect` for `request`
 * in `root`: prints the progress line (via `progress`) before querying the registry.
 */
export function projectReleaseCheck(root: string, request: ReleaseCheckRequest, options: ReleaseCheckDeps & ReleaseShortfallFormat = {}) {
  return async (progress?: (line: string) => void): Promise<ProjectReleaseCheckResult> => {
    const resolvedLocale = await projectDisplayLocale(root);
    const shortfalls = await checkReleaseShortfalls(root, request, {
      ...options,
      onStart: () => { options.onStart?.(); progress?.(releaseCheckProgress(resolvedLocale)); },
    });
    return { shortfalls, locale: resolvedLocale, lines: releaseShortfallLines(root, shortfalls, resolvedLocale, options) };
  };
}

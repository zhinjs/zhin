/**
 * #1250 release-cooldown-invisible: after `zhin install` / `zhin update`, the packages that did not
 * reach their target version (the registry's `latest` dist-tag, or the version / dist-tag asked
 * for), and whether pnpm's release cooldown (`minimumReleaseAge`) explains it.
 *
 * - `install name[@version|@tag]`: the installed package against the requested version or tag,
 *   else `latest`.
 * - `update name…`: each named package; `name@x.y.z` against that version, a bare name against
 *   `latest` when the declared range allows it (else the newest in-range release not above `latest`).
 * - `update` (all dependencies): the root's declared Zhin packages (`zhin.js`, `@zhin.js/*`) the same
 *   way — the packages the cooldown matters for, with a bounded number of registry queries.
 *
 * A registry that cannot be reached skips the check: it never fails the command it follows.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Locale } from '@zhin.js/plugin-runtime';
import {
  DEFAULT_RELEASE_COOLDOWN_MINUTES,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  npmRegistryReleaseLookup,
  releaseShortfallHeader,
  type RegistryReleaseInfo,
  type RegistryReleaseLookup,
  type ReleaseCheckItem,
  type ReleaseShortfall,
} from '@zhin.js/scaffold-wizard';
import { semver } from '../plugin-check/semver.js';
import { projectDisplayLocale } from './cli-locale.js';
import { configuredReleaseAge, detectPnpmMajor, isZhinPackage, readInstalledPackageVersion } from './installed-versions.js';
import { detectsPnpm } from './update-preview.js';

export type { ReleaseShortfall } from '@zhin.js/scaffold-wizard';

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
const DIST_TAG = /^[A-Za-z][\w.-]*$/u;

export interface ReleaseCheckRequest {
  readonly operation: 'install' | 'update' | 'uninstall';
  readonly packages: readonly string[] | 'all';
}

export interface ReleaseCheckDeps {
  /** Registry lookup (default `npm view <name> dist-tags time --json` in the project root). */
  readonly lookup?: RegistryReleaseLookup;
  /** The cooldown in minutes (default: read from the project, see {@link projectReleaseCooldownMinutes}). */
  readonly cooldownMinutes?: number;
  readonly now?: () => number;
}

function readManifest(root: string): Record<string, unknown> {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, unknown>; } catch { return {}; }
}

function declaredRanges(manifest: Record<string, unknown>): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of DEPENDENCY_FIELDS) {
    const entries = manifest[field];
    if (!entries || typeof entries !== 'object') continue;
    for (const [name, range] of Object.entries(entries as Record<string, unknown>)) {
      if (typeof range === 'string' && !out.has(name)) out.set(name, range);
    }
  }
  return out;
}

/**
 * `name`, `name@1.2.3`, `name@next`, `npm:name@^1` → name plus the exact version or dist-tag asked
 * for. A range is not a target (the declared range decides, as for a bare name).
 */
export function splitRequestedSpec(spec: string): { readonly name: string; readonly requested?: string } {
  const bare = spec.trim().replace(/^npm:/u, '');
  const at = bare.lastIndexOf('@');
  if (at <= 0) return { name: bare };
  const name = bare.slice(0, at);
  const wanted = bare.slice(at + 1).trim();
  if (semver.valid(wanted) !== null && !wanted.startsWith('v') && !wanted.startsWith('=')) return { name, requested: wanted };
  if (semver.validRange(wanted) === null && DIST_TAG.test(wanted)) return { name, requested: wanted };
  return { name };
}

/**
 * The project's release cooldown in minutes, as its pnpm reads it: the configured
 * `minimumReleaseAge`, else pnpm 11's one-day default; 0 for pnpm 10 and earlier without one, and
 * for projects that do not install with pnpm.
 */
export function projectReleaseCooldownMinutes(root: string, pnpmMajor: number | undefined = detectPnpmMajor(root)): number {
  if (!detectsPnpm(root)) return 0;
  const configured = configuredReleaseAge(root, readManifest(root), pnpmMajor);
  if (configured) return Math.max(0, configured.minutes);
  return (pnpmMajor ?? 0) >= 11 ? DEFAULT_RELEASE_COOLDOWN_MINUTES : 0;
}

/** The items to check after `request` (see the module comment). */
export function releaseCheckItems(root: string, request: ReleaseCheckRequest): ReleaseCheckItem[] {
  if (request.operation === 'uninstall') return [];
  const declared = declaredRanges(readManifest(root));
  const specs: { readonly name: string; readonly requested?: string }[] = request.packages === 'all'
    ? [...declared].filter(([name, range]) => isZhinPackage(name) && semver.validRange(range) !== null).map(([name]) => ({ name }))
    : request.packages.map(splitRequestedSpec);
  const seen = new Set<string>();
  const items: ReleaseCheckItem[] = [];
  for (const spec of specs) {
    if (!spec.name || seen.has(spec.name)) continue;
    seen.add(spec.name);
    items.push({ name: spec.name, installed: readInstalledPackageVersion(root, spec.name), ...(spec.requested ? { requested: spec.requested } : {}) });
  }
  return items;
}

/**
 * The target of a bare name: `latest` when the declared range allows it (or nothing is declared),
 * else the newest release in range that is not above `latest`. Non-semver specifiers (`workspace:`,
 * `link:`, git) are skipped.
 */
function rangeTarget(declared: ReadonlyMap<string, string>) {
  return (item: ReleaseCheckItem, info: RegistryReleaseInfo): string | undefined => {
    const latest = info.tags.latest;
    if (!latest || semver.valid(latest) === null) return undefined;
    const range = declared.get(item.name);
    if (range === undefined) return latest;
    if (semver.validRange(range) === null) return undefined;
    if (semver.satisfies(latest, range)) return latest;
    const candidates = Object.keys(info.time).filter(version => semver.valid(version) !== null && !version.includes('-') && !semver.gt(version, latest));
    return semver.maxSatisfying(candidates, range) ?? undefined;
  };
}

/** The shortfalls after `request` ran in `root`; [] when nothing fell short or the registry cannot say. */
export async function checkReleaseShortfalls(root: string, request: ReleaseCheckRequest, deps: ReleaseCheckDeps = {}): Promise<ReleaseShortfall[]> {
  try {
    const items = releaseCheckItems(root, request);
    if (items.length === 0) return [];
    return await findReleaseShortfalls(items, {
      lookup: deps.lookup ?? npmRegistryReleaseLookup(root),
      cooldownMinutes: deps.cooldownMinutes ?? projectReleaseCooldownMinutes(root),
      resolveTarget: rangeTarget(declaredRanges(readManifest(root))),
      ...(deps.now ? { now: deps.now } : {}),
    });
  } catch {
    return [];
  }
}

/** Header plus one indented line per shortfall. */
export function releaseShortfallLines(rows: readonly ReleaseShortfall[], locale: Locale, now?: () => number): string[] {
  if (rows.length === 0) return [];
  return [releaseShortfallHeader(rows.length, locale), ...formatReleaseShortfalls(rows, locale, now ? { now } : {}).map(line => `  - ${line}`)];
}

/** The `releaseCheck` of `runPackageOperationViaGateway` / `runPackageOperationDirect` for `request` in `root`. */
export function projectReleaseCheck(root: string, request: ReleaseCheckRequest, deps: ReleaseCheckDeps = {}) {
  return async (): Promise<{ readonly shortfalls: readonly ReleaseShortfall[]; readonly locale: Locale }> => {
    const shortfalls = await checkReleaseShortfalls(root, request, deps);
    return { shortfalls, locale: shortfalls.length ? await projectDisplayLocale(root) : 'zh-CN' };
  };
}

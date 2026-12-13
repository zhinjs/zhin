/**
 * The pnpm release cooldown (`minimumReleaseAge`) of a project, read one way for every caller
 * (#1250 release-cooldown-invisible): the CLI (`zhin install` / `zhin update`), the scaffold and the
 * Console update check. It lives here because those callers share no other package their layers
 * may import. Zero dependencies: `pnpm-workspace.yaml` is read with a small line parser that only
 * understands the two top-level keys it needs.
 */
import fs from 'node:fs';
import path from 'node:path';

/** pnpm 11's default `minimumReleaseAge` (minutes). */
export const DEFAULT_RELEASE_COOLDOWN_MINUTES = 1440;

export interface ProjectReleaseCooldown {
  /** Minutes a fresh release is held back; 0 when no gate applies. */
  readonly minutes: number;
  /**
   * Where {@link minutes} comes from: `pnpm-workspace.yaml`, `.npmrc` / `package.json` (pnpm 10 and
   * earlier only), `pnpm-default` (pnpm 11+, or pnpm not pinned and not known), `pnpm-10` (pnpm 10
   * or earlier without a setting, or a pnpm before 10.16 that has none), `not-pnpm` (another package manager).
   */
  readonly source: 'pnpm-workspace.yaml' | '.npmrc' | 'package.json' | 'pnpm-default' | 'pnpm-10' | 'not-pnpm';
  /** `pnpm-workspace.yaml#minimumReleaseAgeExclude` entries. */
  readonly excludes: readonly string[];
}

export interface ProjectReleaseCooldownOptions {
  /**
   * The pnpm version on this machine (`pnpm --version`), asked once when `packageManager` pins no
   * pnpm version. Omitted (or undefined): {@link pnpmMajor} is asked instead.
   */
  readonly pnpmVersion?: () => string | undefined;
  /**
   * The pnpm major on this machine, asked only when `packageManager` pins no pnpm version and
   * {@link pnpmVersion} gives none. Omitted (or undefined): treated as possibly pnpm 11 — a
   * deployment or CI may run it. A bare major cannot tell pnpm 10.0–10.15 (no setting) from
   * 10.16+, so pnpm 10 counts as reading it.
   */
  readonly pnpmMajor?: () => number | undefined;
}

function readText(file: string): string | undefined {
  try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return /^(['"]).*\1$/u.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/** Strips a trailing ` # comment` (outside quotes, which these values never need). */
function stripComment(value: string): string {
  const at = value.search(/\s#/u);
  return at < 0 ? value : value.slice(0, at);
}

/** Top-level `minimumReleaseAge` and `minimumReleaseAgeExclude` of a `pnpm-workspace.yaml` text. */
export function parseWorkspaceReleaseSettings(text: string): { readonly minutes?: number; readonly excludes: readonly string[] } {
  let minutes: number | undefined;
  const excludes: string[] = [];
  const lines = text.split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = /^(minimumReleaseAge|minimumReleaseAgeExclude)\s*:(.*)$/u.exec(line);
    if (!match) continue;
    const value = stripComment(match[2]!).trim();
    if (match[1] === 'minimumReleaseAge') {
      const number = Number(unquote(value));
      if (value !== '' && Number.isFinite(number)) minutes = number;
      continue;
    }
    if (value.startsWith('[')) {
      // Flow sequence, possibly over several lines: read up to the closing `]`.
      let flow = value;
      while (!flow.includes(']') && index + 1 < lines.length) {
        index += 1;
        flow += ` ${stripComment(lines[index]!).trim()}`;
      }
      for (const item of flow.slice(1, flow.includes(']') ? flow.indexOf(']') : undefined).split(',')) {
        if (unquote(item)) excludes.push(unquote(item));
      }
      continue;
    }
    // Block sequence: the indented `- item` lines that follow.
    for (let next = index + 1; next < lines.length; next += 1) {
      const item = /^\s*-(.*)$/u.exec(lines[next]!);
      if (item) { const entry = unquote(stripComment(item[1]!)); if (entry) excludes.push(entry); continue; }
      if (/^\s*(#.*)?$/u.test(lines[next]!)) continue;
      break;
    }
  }
  return { ...(minutes === undefined ? {} : { minutes }), excludes };
}

/** `minimum-release-age` / `minimumReleaseAge` of an `.npmrc` text (the last assignment wins). */
function npmrcReleaseAge(text: string): number | undefined {
  let value: number | undefined;
  for (const raw of text.split(/\r?\n/u)) {
    const match = /^\s*(minimum-release-age|minimumReleaseAge)\s*=(.*)$/u.exec(raw);
    if (match) {
      const number = Number(unquote(match[2]!));
      if (Number.isFinite(number)) value = number;
    }
  }
  return value;
}

const OTHER_LOCKFILES = ['package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb'];

/**
 * Whether a pnpm version reads `minimumReleaseAge` (pnpm 10.16 and later). `false` only when the
 * version is known to predate it (`9.15.0`, `10.15.1`, `9`, a major below 10); undefined when the
 * version is unknown or too partial to tell (`10`, `latest`). Build metadata and a leading `v` are
 * ignored; a 10.16 pre-release counts as reading it.
 */
export function pnpmReadsReleaseAge(version: string | number | undefined): boolean | undefined {
  if (version === undefined) return undefined;
  const match = /^v?(\d+)(?:\.(\d+))?/u.exec(String(version).trim());
  if (!match) return undefined;
  const major = Number(match[1]);
  if (major !== 10) return major > 10;
  return match[2] === undefined ? undefined : Number(match[2]) >= 16;
}

/**
 * The project's release cooldown as its pnpm reads it:
 * 1. a `packageManager` other than pnpm (or, without one, an npm / yarn / bun lockfile and no
 *    `pnpm-lock.yaml`): no gate;
 * 2. a pnpm that predates the setting (pinned, else the local `options.pnpmVersion` /
 *    `options.pnpmMajor`, below 10.16 — see {@link pnpmReadsReleaseAge}): no gate;
 * 3. `pnpm-workspace.yaml#minimumReleaseAge` (read by pnpm 10.16+ and 11);
 * 4. pnpm 10 (pinned, else local): the project `.npmrc`
 *    (`minimum-release-age`), then `package.json#pnpm.minimumReleaseAge`, else no gate;
 * 5. otherwise pnpm 11's one-day default.
 * User-level and global pnpm settings are not read.
 */
export function readProjectReleaseCooldown(projectRoot: string, options: ProjectReleaseCooldownOptions = {}): ProjectReleaseCooldown {
  let manifest: { packageManager?: unknown; pnpm?: { minimumReleaseAge?: unknown } } = {};
  try {
    const parsed: unknown = JSON.parse(readText(path.join(projectRoot, 'package.json')) ?? '{}');
    manifest = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as typeof manifest : {};
  } catch { manifest = {}; }
  const workspace = parseWorkspaceReleaseSettings(readText(path.join(projectRoot, 'pnpm-workspace.yaml')) ?? '');
  const excludes = workspace.excludes;
  const manager = typeof manifest.packageManager === 'string' ? manifest.packageManager.trim() : undefined;
  const [managerName, managerVersion] = manager ? [manager.split('@')[0], manager.split('@')[1]] : [undefined, undefined];
  if (managerName !== undefined && managerName !== 'pnpm') return { minutes: 0, source: 'not-pnpm', excludes };
  if (managerName === undefined && !fs.existsSync(path.join(projectRoot, 'pnpm-lock.yaml'))
    && OTHER_LOCKFILES.some(file => fs.existsSync(path.join(projectRoot, file)))) {
    return { minutes: 0, source: 'not-pnpm', excludes };
  }
  // A workspace value of 0 means no gate under every pnpm: decide without asking pnpm.
  if (workspace.minutes !== undefined && workspace.minutes <= 0) return { minutes: 0, source: 'pnpm-workspace.yaml', excludes };
  // The pnpm that installs: the pinned version, else the local one (asked once, lazily).
  // A pin decides when it tells whether pnpm reads the setting: `pnpm@9`, `pnpm@11`, `pnpm@10.15.1`.
  // `pnpm@10` cannot tell 10.15 from 10.16, so the local pnpm is asked; the pin still stands when the
  // local pnpm is unknown or has another major (Corepack installs with the pinned one, not the local).
  const pinned = managerVersion !== undefined && pnpmReadsReleaseAge(managerVersion) !== undefined;
  const local: string | number | undefined = pinned ? undefined : options.pnpmVersion?.() ?? options.pnpmMajor?.();
  // A pin without a major (`pnpm@latest`) says nothing: the local pnpm decides then.
  const pinMajor = majorOf(managerVersion);
  const pnpm: string | number | undefined = pinned
    ? managerVersion
    : pinMajor !== undefined && (local === undefined || majorOf(local) !== pinMajor) ? managerVersion : local;
  // pnpm reads `minimumReleaseAge` (any source) from 10.16 on.
  if (pnpmReadsReleaseAge(pnpm) === false) return { minutes: 0, source: 'pnpm-10', excludes };
  if (workspace.minutes !== undefined) return { minutes: Math.max(0, workspace.minutes), source: 'pnpm-workspace.yaml', excludes };
  const major = majorOf(pnpm);
  if (major !== undefined && Number.isFinite(major) && major < 11) {
    const fromNpmrc = npmrcReleaseAge(readText(path.join(projectRoot, '.npmrc')) ?? '');
    if (fromNpmrc !== undefined) return { minutes: Math.max(0, fromNpmrc), source: '.npmrc', excludes };
    const fromPackage = Number(manifest.pnpm?.minimumReleaseAge);
    if (manifest.pnpm?.minimumReleaseAge !== undefined && Number.isFinite(fromPackage)) return { minutes: Math.max(0, fromPackage), source: 'package.json', excludes };
    return { minutes: 0, source: 'pnpm-10', excludes };
  }
  return { minutes: DEFAULT_RELEASE_COOLDOWN_MINUTES, source: 'pnpm-default', excludes };
}

function majorOf(version: string | number | undefined): number | undefined {
  if (version === undefined) return undefined;
  const major = Number.parseInt(String(version).trim().replace(/^v/u, ''), 10);
  return Number.isFinite(major) ? major : undefined;
}

const EXACT_VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

/** `a` compared with `b` (semver precedence, build metadata ignored); undefined when either is not a version. */
export function compareReleaseVersions(a: string, b: string): number | undefined {
  const left = EXACT_VERSION.exec(a.trim());
  const right = EXACT_VERSION.exec(b.trim());
  if (!left || !right) return undefined;
  for (let index = 1; index <= 3; index += 1) {
    const diff = Number(left[index]) - Number(right[index]);
    if (diff !== 0) return Math.sign(diff);
  }
  const [lp, rp] = [left[4], right[4]];
  if (lp === rp) return 0;
  if (lp === undefined) return 1;
  if (rp === undefined) return -1;
  const ls = lp.split('.');
  const rs = rp.split('.');
  for (let index = 0; index < Math.max(ls.length, rs.length); index += 1) {
    const [x, y] = [ls[index], rs[index]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const [xn, yn] = [/^\d+$/u.test(x), /^\d+$/u.test(y)];
    if (xn && yn) return Math.sign(Number(x) - Number(y));
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Whether an exclusion entry list (`name`, `name@1.2.3`, `name@1.0.0 || 1.0.1`, `@scope/*`) covers
 * `name@version`. Versions compare by semver precedence, so build metadata (`+build`) is ignored;
 * name patterns support `*` only, as pnpm's matcher does.
 */
export function isReleaseExcluded(excludes: readonly string[], name: string, version: string): boolean {
  return excludes.some((entry) => {
    const at = entry.lastIndexOf('@');
    const [pattern, versions] = at > 0 ? [entry.slice(0, at), entry.slice(at + 1)] : [entry, undefined];
    const matches = pattern.includes('*')
      ? new RegExp(`^${pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\/]/gu, '\\$&')).join('.*')}$`, 'u').test(name)
      : pattern === name;
    return matches && (versions === undefined || versions.split('||').some(item => compareReleaseVersions(item.trim(), version) === 0));
  });
}

/**
 * Releases an install did not reach (#1250 release-cooldown-invisible). pnpm 11 holds back
 * releases younger than `minimumReleaseAge` (one day by default) and quietly installs the previous
 * one: the scaffold, `zhin install` and `zhin update` then report success at the old version. After
 * the install, compare what landed in node_modules with the target (the registry's `latest`
 * dist-tag, or the version / dist-tag the user asked for) and name every package that fell short,
 * saying whether the release cooldown explains it.
 *
 * Shared by create-zhin-app and `@zhin.js/cli`; registry answers come from an injectable lookup so
 * callers and tests never need the network.
 */
import { execFile } from 'node:child_process';
import type { Locale } from '@zhin.js/plugin-runtime';

/** pnpm 11's default `minimumReleaseAge` (minutes). */
export const DEFAULT_RELEASE_COOLDOWN_MINUTES = 1440;

/** What the registry says about one package: its dist-tags and the publication time of each version. */
export interface RegistryReleaseInfo {
  readonly tags: Readonly<Record<string, string>>;
  /** `version → ISO time` (`npm view <name> time`); `created` / `modified` are ignored. */
  readonly time: Readonly<Record<string, string>>;
}

/** Looks one package up; undefined (never a throw) when the registry cannot say. */
export type RegistryReleaseLookup = (name: string) => Promise<RegistryReleaseInfo | undefined>;

export interface ReleaseCheckItem {
  readonly name: string;
  /** Version in node_modules after the install; undefined when missing. */
  readonly installed: string | undefined;
  /** An exact version or a dist-tag the user asked for; default the `latest` dist-tag. */
  readonly requested?: string;
}

export interface ReleaseShortfall {
  readonly name: string;
  readonly installed: string | undefined;
  /** The version the install should have reached. */
  readonly target: string;
  /** Publication time of {@link target} (ISO), when the registry said. */
  readonly publishedAt?: string;
  /** {@link target} is younger than the release cooldown: pnpm held it back on purpose. */
  readonly cooldown: boolean;
  /** When the cooldown of {@link target} ends (ISO); only on cooldown rows. */
  readonly availableAt?: string;
  /** The cooldown in minutes the row was judged by (0: no gate). */
  readonly cooldownMinutes: number;
}

export interface ReleaseCheckOptions {
  readonly lookup: RegistryReleaseLookup;
  /** The project's `minimumReleaseAge` in minutes; 0 when no gate applies. */
  readonly cooldownMinutes: number;
  /**
   * The target of an item without {@link ReleaseCheckItem.requested}, from the registry answer
   * (`latest` dist-tag by default). Return undefined to skip the item (e.g. `latest` is outside
   * the declared range: the update does not reach it anyway).
   */
  readonly resolveTarget?: (item: ReleaseCheckItem, info: RegistryReleaseInfo) => string | undefined;
  readonly now?: () => number;
  readonly concurrency?: number;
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

/** Whether `value` is an exact version (`1.2.3`, `1.2.3-beta.1`). */
export function isExactReleaseVersion(value: string): boolean {
  return EXACT_VERSION.test(value.trim()) && !value.trim().startsWith('v');
}

/** Parses `npm view <name> dist-tags time --json`. */
export function parseRegistryReleaseInfo(stdout: string): RegistryReleaseInfo | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { return undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const record = parsed as { 'dist-tags'?: unknown; time?: unknown };
  const strings = (value: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) if (typeof entry === 'string') out[key] = entry;
    }
    return out;
  };
  const tags = strings(record['dist-tags']);
  if (Object.keys(tags).length === 0) return undefined;
  return { tags, time: strings(record.time) };
}

/** npm package names (validate-npm-package-name rules for new packages); others are never queried. */
const NPM_PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;

/** `npm view <name> dist-tags time --json` in `cwd`, so the project's `.npmrc` picks the registry. */
export function npmRegistryReleaseLookup(cwd: string, timeoutMs = 15_000): RegistryReleaseLookup {
  return (name) => new Promise((resolve) => {
    if (name.length > 214 || !NPM_PACKAGE_NAME.test(name)) { resolve(undefined); return; }
    try {
      execFile('npm', ['view', name, 'dist-tags', 'time', '--json'], {
        cwd,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === 'win32',
        env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false' },
      }, (error, stdout) => resolve(error ? undefined : parseRegistryReleaseInfo(stdout)));
    } catch {
      resolve(undefined);
    }
  });
}

/** The target of one item: the requested version, the requested dist-tag, or `latest`. */
function targetOf(item: ReleaseCheckItem, info: RegistryReleaseInfo, options: ReleaseCheckOptions): string | undefined {
  const requested = item.requested?.trim();
  if (requested) return isExactReleaseVersion(requested) ? requested : info.tags[requested];
  return options.resolveTarget ? options.resolveTarget(item, info) : info.tags.latest;
}

/**
 * The items whose installed version is below their target, in the order given. A registry that
 * cannot be reached, or a target that is not a version, skips the item: the check never fails the
 * install it follows.
 */
export async function findReleaseShortfalls(items: readonly ReleaseCheckItem[], options: ReleaseCheckOptions): Promise<ReleaseShortfall[]> {
  const now = (options.now ?? Date.now)();
  const cooldownMs = Math.max(0, options.cooldownMinutes) * 60_000;
  const results: (ReleaseShortfall | undefined)[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      const item = items[index]!;
      let info: RegistryReleaseInfo | undefined;
      try { info = await options.lookup(item.name); } catch { info = undefined; }
      if (!info) continue;
      const target = targetOf(item, info, options);
      if (!target || !isExactReleaseVersion(target)) continue;
      if (item.installed !== undefined) {
        const order = compareReleaseVersions(item.installed, target);
        if (order === undefined || order >= 0) continue;
      }
      const publishedAt = info.time[target];
      const published = publishedAt ? Date.parse(publishedAt) : Number.NaN;
      const cooldown = cooldownMs > 0 && Number.isFinite(published) && now - published < cooldownMs;
      results[index] = {
        name: item.name,
        installed: item.installed,
        target,
        ...(publishedAt ? { publishedAt } : {}),
        cooldown,
        ...(cooldown ? { availableAt: new Date(published + cooldownMs).toISOString() } : {}),
        cooldownMinutes: options.cooldownMinutes,
      };
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 6, items.length)) }, worker));
  return results.filter((row): row is ReleaseShortfall => row !== undefined);
}

/** `zhin.js` and `@zhin.js/*`: what `zhin migrate` upgrades (and adds to `minimumReleaseAgeExclude`). */
export function isZhinReleasePackage(name: string): boolean {
  return name === 'zhin.js' || name.startsWith('@zhin.js/');
}

function duration(minutes: number, locale: Locale): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return locale === 'en' ? `${hours} hour${hours === 1 ? '' : 's'}` : `${hours} 小时`;
  }
  return locale === 'en' ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${minutes} 分钟`;
}

/** Time left until `availableAt`, rounded up to an hour (or minutes below one hour). */
function remaining(availableAt: string, now: number, locale: Locale): string | undefined {
  const left = Date.parse(availableAt) - now;
  if (!Number.isFinite(left) || left <= 0) return undefined;
  const minutes = Math.ceil(left / 60_000);
  return minutes >= 60 ? duration(Math.ceil(minutes / 60) * 60, locale) : duration(minutes, locale);
}

export interface FormatReleaseShortfallOptions {
  /** How the user runs migrate in this context (default `zhin migrate`). */
  readonly migrateCommand?: string;
  readonly now?: () => number;
}

/**
 * One line per shortfall (no header), e.g.
 * `zhin.js 1.11.1 发布不足 24 小时，已暂缓，当前为 1.11.0（约 5 小时后可安装）；需要立即升级请运行 zhin migrate`.
 */
export function formatReleaseShortfalls(rows: readonly ReleaseShortfall[], locale: Locale, options: FormatReleaseShortfallOptions = {}): string[] {
  const migrate = options.migrateCommand ?? 'zhin migrate';
  const now = (options.now ?? Date.now)();
  const en = locale === 'en';
  return rows.map((row) => {
    const current = row.installed === undefined
      ? (en ? 'not installed' : '当前未安装')
      : (en ? `installed: ${row.installed}` : `当前为 ${row.installed}`);
    if (!row.cooldown) {
      return en
        ? `${row.name} did not reach ${row.target} (${current}): check the package manager output above (registry mirror lag, overrides, the declared range)`
        : `${row.name} 未达到目标版本 ${row.target}，${current}：请检查上方包管理器输出（registry 镜像同步、overrides、声明的版本范围）`;
    }
    const age = duration(row.cooldownMinutes, locale);
    const left = row.availableAt ? remaining(row.availableAt, now, locale) : undefined;
    const wait = left ? (en ? `; installable in about ${left}` : `（约 ${left}后可安装）`) : '';
    const fix = isZhinReleasePackage(row.name)
      ? (en ? `to upgrade now, run ${migrate}` : `需要立即升级请运行 ${migrate}`)
      : (en
        ? `to install it now, add "${row.name}@${row.target}" to minimumReleaseAgeExclude in pnpm-workspace.yaml and run the command again`
        : `需要立即安装请在 pnpm-workspace.yaml 的 minimumReleaseAgeExclude 中加入 "${row.name}@${row.target}" 后重新运行`);
    return en
      ? `${row.name} ${row.target} was published less than ${age} ago and is held back by pnpm's release cooldown (minimumReleaseAge), ${current}${wait}; ${fix}`
      : `${row.name} ${row.target} 发布不足 ${age}，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，${current}${wait}；${fix}`;
  });
}

/** Header line before {@link formatReleaseShortfalls}. */
export function releaseShortfallHeader(count: number, locale: Locale): string {
  return locale === 'en'
    ? `${count} package${count === 1 ? '' : 's'} did not reach the target version (the registry's latest, or the version you asked for):`
    : `${count} 个包没有装上目标版本（registry 的 latest，或你指定的版本）：`;
}

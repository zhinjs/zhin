/**
 * Releases an install did not reach (#1250 release-cooldown-invisible). pnpm 11 holds back
 * releases younger than `minimumReleaseAge` (one day by default) and quietly installs the previous
 * one: the scaffold, `zhin install` and `zhin update` then report success at the old version. After
 * the install, compare what landed in node_modules with the target (the registry's `latest`
 * dist-tag, or the version / dist-tag the user asked for) and name every package that fell short,
 * saying whether the release cooldown explains it.
 *
 * Shared by create-zhin-app and `@zhin.js/cli`; registry answers come from an injectable lookup so
 * callers and tests never need the network. The whole check is bounded by a deadline, and gives up
 * when the first lookup cannot reach the registry.
 */
import { execFile } from 'node:child_process';
import { compareReleaseVersions, isReleaseExcluded, type Locale } from '@zhin.js/plugin-runtime';

export {
  DEFAULT_RELEASE_COOLDOWN_MINUTES,
  compareReleaseVersions,
  isReleaseExcluded,
  readProjectReleaseCooldown,
  type ProjectReleaseCooldown,
} from '@zhin.js/plugin-runtime';

/** The whole check (all lookups) ends this long after it began. */
export const DEFAULT_RELEASE_CHECK_DEADLINE_MS = 10_000;
/** One lookup's timeout (cut to the time left before the deadline). */
export const DEFAULT_RELEASE_LOOKUP_TIMEOUT_MS = 8_000;

/** What the registry says about one package: its dist-tags and the publication time of each version. */
export interface RegistryReleaseInfo {
  readonly tags: Readonly<Record<string, string>>;
  /** `version → ISO time` (`npm view <name> time`); `created` / `modified` are ignored. */
  readonly time: Readonly<Record<string, string>>;
}

/**
 * Looks one package up within `timeoutMs`. `null`: the registry answered that it does not publish
 * the package (private, unpublished); `undefined`: the registry could not be reached. Never throws.
 */
export type RegistryReleaseLookup = (name: string, options: { readonly timeoutMs: number }) => Promise<RegistryReleaseInfo | null | undefined>;

export interface ReleaseCheckItem {
  readonly name: string;
  /** Version in node_modules after the install; undefined (not found) skips the item. */
  readonly installed: string | undefined;
  /** An exact version or a dist-tag the user asked for. */
  readonly requested?: string;
  /** The target is the `latest` dist-tag whatever the declared range says (a bare `install name`). */
  readonly latest?: boolean;
}

export interface ReleaseShortfall {
  readonly name: string;
  readonly installed: string;
  /** The version the install should have reached. */
  readonly target: string;
  /** The dist-tag the user asked for (`name@next`), when the target came from one other than `latest`. */
  readonly requestedTag?: string;
  /** The target is the exact version the user asked for (`name@1.2.3`): migrate (which moves to `latest`) is not the remedy. */
  readonly requestedVersion?: true;
  /** Publication time of {@link target} (ISO), when the registry said. */
  readonly publishedAt?: string;
  /** {@link target} is younger than the release cooldown and not excluded from it: pnpm held it back on purpose. */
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
  /** `minimumReleaseAgeExclude` entries: an excluded target is never explained by the cooldown. */
  readonly excludes?: readonly string[];
  /**
   * The target of an item without {@link ReleaseCheckItem.requested} / {@link ReleaseCheckItem.latest},
   * from the registry answer (`latest` dist-tag by default). Return undefined to skip the item.
   */
  readonly resolveTarget?: (item: ReleaseCheckItem, info: RegistryReleaseInfo) => string | undefined;
  readonly now?: () => number;
  readonly concurrency?: number;
  /** Default {@link DEFAULT_RELEASE_CHECK_DEADLINE_MS}. */
  readonly deadlineMs?: number;
  /** Default {@link DEFAULT_RELEASE_LOOKUP_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
}

/** Whether `value` is an exact version (`1.2.3`, `1.2.3-beta.1`). */
export function isExactReleaseVersion(value: string): boolean {
  return !value.trim().startsWith('v') && compareReleaseVersions(value, value) === 0;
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

/**
 * The `npm view` arguments of one lookup: no fetch retries and a fetch timeout matching the time
 * left, so an unreachable registry fails at once instead of after npm's own retries and back-off.
 */
export function npmViewReleaseArgs(name: string, timeoutMs: number): string[] {
  return ['view', name, 'dist-tags', 'time', '--json', '--fetch-retries=0', `--fetch-timeout=${Math.max(1, Math.floor(timeoutMs))}`];
}

/** `npm view <name> dist-tags time --json` in `cwd`, so the project's `.npmrc` picks the registry (scoped registries and auth included). */
export function npmRegistryReleaseLookup(cwd: string): RegistryReleaseLookup {
  return (name, { timeoutMs }) => new Promise((resolve) => {
    if (name.length > 214 || !NPM_PACKAGE_NAME.test(name)) { resolve(null); return; }
    try {
      execFile('npm', npmViewReleaseArgs(name, timeoutMs), {
        cwd,
        encoding: 'utf8',
        timeout: Math.max(1, timeoutMs),
        killSignal: 'SIGKILL',
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === 'win32',
        env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false' },
      }, (error, stdout, stderr) => {
        // `npm view` of a name the registry does not publish exits with E404: it answered.
        if (error) resolve(/\bE404\b/u.test(`${stderr ?? ''}\n${stdout ?? ''}`) ? null : undefined);
        else resolve(parseRegistryReleaseInfo(stdout) ?? null);
      });
    } catch {
      resolve(undefined);
    }
  });
}

/** The target of one item: the requested version, the requested dist-tag, `latest`, or the caller's choice. */
function targetOf(item: ReleaseCheckItem, info: RegistryReleaseInfo, options: ReleaseCheckOptions): string | undefined {
  const requested = item.requested?.trim();
  if (requested) return isExactReleaseVersion(requested) ? requested : info.tags[requested];
  if (item.latest) return info.tags.latest;
  return options.resolveTarget ? options.resolveTarget(item, info) : info.tags.latest;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, ms));
    timer.unref?.();
    promise.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(fallback); });
  });
}

/**
 * The items whose installed version is below their target, in the order given. Items without an
 * installed version are skipped. The first lookup runs alone: when it cannot reach the registry the
 * check ends with no rows. Lookups not finished by the deadline are left out. Never throws.
 */
export async function findReleaseShortfalls(items: readonly ReleaseCheckItem[], options: ReleaseCheckOptions): Promise<ReleaseShortfall[]> {
  const candidates = items.filter(item => item.installed !== undefined);
  if (candidates.length === 0) return [];
  const clock = options.now ?? Date.now;
  const now = clock();
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEFAULT_RELEASE_CHECK_DEADLINE_MS);
  const timeoutMs = options.timeoutMs ?? DEFAULT_RELEASE_LOOKUP_TIMEOUT_MS;
  const cooldownMs = Math.max(0, options.cooldownMinutes) * 60_000;
  const results: (ReleaseShortfall | undefined)[] = new Array(candidates.length);
  const lookup = async (name: string): Promise<RegistryReleaseInfo | null | undefined> => {
    const left = Math.min(timeoutMs, deadline - Date.now());
    if (left <= 0) return undefined;
    return withTimeout(Promise.resolve().then(() => options.lookup(name, { timeoutMs: left })), left, undefined);
  };
  const judge = (index: number, info: RegistryReleaseInfo): void => {
    const item = candidates[index]!;
    const target = targetOf(item, info, options);
    if (!target || !isExactReleaseVersion(target)) return;
    const order = compareReleaseVersions(item.installed!, target);
    if (order === undefined || order >= 0) return;
    const requestedTag = item.requested && !isExactReleaseVersion(item.requested) && item.requested !== 'latest' ? item.requested : undefined;
    const requestedVersion = item.requested !== undefined && isExactReleaseVersion(item.requested.trim());
    const publishedAt = info.time[target];
    const published = publishedAt ? Date.parse(publishedAt) : Number.NaN;
    const excluded = isReleaseExcluded(options.excludes ?? [], item.name, target);
    const cooldown = !excluded && cooldownMs > 0 && Number.isFinite(published) && now - published < cooldownMs;
    results[index] = {
      name: item.name,
      installed: item.installed!,
      target,
      ...(requestedTag ? { requestedTag } : {}),
      ...(requestedVersion ? { requestedVersion: true as const } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      cooldown,
      ...(cooldown ? { availableAt: new Date(published + cooldownMs).toISOString() } : {}),
      cooldownMinutes: options.cooldownMinutes,
    };
  };
  const first = await lookup(candidates[0]!.name);
  if (first === undefined) return [];
  if (first) judge(0, first);
  let next = 1;
  const worker = async (): Promise<void> => {
    while (next < candidates.length && Date.now() < deadline) {
      const index = next++;
      const info = await lookup(candidates[index]!.name);
      if (info) judge(index, info);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 4, candidates.length - 1)) }, worker));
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
  /** The gateway runs: migrate must not install under a running instance (`zhin stop` first). */
  readonly gatewayRunning?: boolean;
  /** The project declares this package with an exact version: migrate needs `--include-pinned`. */
  readonly pinned?: (name: string) => boolean;
  readonly now?: () => number;
}

function upgradeAdvice(row: ReleaseShortfall, locale: Locale, options: FormatReleaseShortfallOptions): string {
  const en = locale === 'en';
  // Migrate moves Zhin packages to `latest`; a requested version or dist-tag, or another package, needs an exclusion.
  if (row.requestedTag !== undefined || row.requestedVersion || !isZhinReleasePackage(row.name)) {
    return en
      ? `to install it now, add "${row.name}@${row.target}" to minimumReleaseAgeExclude in pnpm-workspace.yaml and run the command again`
      : `需要立即安装请在 pnpm-workspace.yaml 的 minimumReleaseAgeExclude 中加入 "${row.name}@${row.target}" 后重新运行`;
  }
  const migrate = `${options.migrateCommand ?? 'zhin migrate'}${options.pinned?.(row.name) ? ' --include-pinned' : ''}`;
  if (options.gatewayRunning) {
    return en
      ? `to upgrade now, run zhin stop, then ${migrate}, then zhin start`
      : `需要立即升级请先运行 zhin stop，再运行 ${migrate}，完成后 zhin start`;
  }
  return en ? `to upgrade now, run ${migrate}` : `需要立即升级请运行 ${migrate}`;
}

/**
 * One line per shortfall (no header), e.g.
 * `zhin.js 1.11.1 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.11.0（约 5 小时后可安装）；需要立即升级请运行 zhin migrate`.
 */
export function formatReleaseShortfalls(rows: readonly ReleaseShortfall[], locale: Locale, options: FormatReleaseShortfallOptions = {}): string[] {
  const now = (options.now ?? Date.now)();
  const en = locale === 'en';
  return rows.map((row) => {
    const current = en ? `installed: ${row.installed}` : `当前为 ${row.installed}`;
    if (!row.cooldown) {
      return en
        ? `${row.name} did not reach ${row.target} (${current}): check the package manager output above (registry mirror lag, overrides, the declared range)`
        : `${row.name} 未达到目标版本 ${row.target}，${current}：请检查上方包管理器输出（registry 镜像同步、overrides、声明的版本范围）`;
    }
    const age = duration(row.cooldownMinutes, locale);
    const left = row.availableAt ? remaining(row.availableAt, now, locale) : undefined;
    const wait = left ? (en ? `; installable in about ${left}` : `（约 ${left}后可安装）`) : '';
    const fix = upgradeAdvice(row, locale, options);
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

/** The progress line printed before the registry is queried. */
export function releaseCheckProgress(locale: Locale): string {
  return locale === 'en' ? "Checking the registry's latest versions…" : '正在核对 registry latest…';
}

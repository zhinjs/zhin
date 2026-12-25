import type { Locale } from '@zhin.js/kernel';
import {
  compareReleaseVersions,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  isZhinReleasePackage,
  npmRegistryReleaseLookup,
  readProjectReleaseCooldown,
  releaseCheckProgress,
  releaseShortfallHeader,
  wizardText,
  type RegistryReleaseInfo,
  type RegistryReleaseLookup,
  type ReleaseCheckItem,
  type ReleaseShortfall,
} from './wizard/index.js';
import { execSync } from 'node:child_process';
import chalk from 'chalk';
import path from 'path';
import fs from 'fs-extra';

export async function ensurePnpmInstalled(locale: Locale = 'zh-CN'): Promise<void> {
  try {
    execSync('pnpm --version', { stdio: 'ignore' });
    console.log(chalk.green(wizardText(locale, "✓ 检测到 pnpm 已安装")));
  } catch (error) {
    console.log(chalk.yellow(wizardText(locale, "⚠ 未检测到 pnpm，正在自动安装...")));
    try {
      console.log(chalk.blue(wizardText(locale, "正在执行: npm install -g pnpm")));
      execSync('npm install -g pnpm', { stdio: 'inherit' });
      console.log(chalk.green(wizardText(locale, "✓ pnpm 安装成功！")));
    } catch (installError) {
      const errorMessage = installError instanceof Error ? installError.message : String(installError);
      console.error(chalk.red(wizardText(locale, "✗ pnpm 安装失败，请手动安装:")));
      if (process.env.DEBUG) {
        console.error(chalk.gray(wizardText(locale, "错误详情: {v0}", [errorMessage])));
      }
      console.log(chalk.cyan('  npm install -g pnpm'));
      console.log(chalk.gray(wizardText(locale, "或访问: https://pnpm.io/installation")));
      process.exit(1);
    }
  }
}

/** pnpm 11 writes this placeholder into `allowBuilds` for every dependency whose build script it ignored. */
const ALLOW_BUILDS_PLACEHOLDER = /^\s+([@\w./-]+):\s*set this to true or false\s*$/gmu;

/** Dependencies pnpm left as `allowBuilds.<name>: set this to true or false` (it ignored their build scripts). */
export function findIgnoredBuildPlaceholders(projectPath: string): string[] {
  const file = path.join(projectPath, 'pnpm-workspace.yaml');
  if (!fs.existsSync(file)) return [];
  return [...fs.readFileSync(file, 'utf8').matchAll(ALLOW_BUILDS_PLACEHOLDER)].map(match => match[1]!.replace(/^['"]|['"]$/gu, ''));
}

/** Every dependency declared in the project's package.json is present in its node_modules. */
export function areDeclaredDependenciesInstalled(projectPath: string): boolean {
  try {
    const pkg = fs.readJsonSync(path.join(projectPath, 'package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    if (names.length === 0 || !fs.existsSync(path.join(projectPath, 'node_modules'))) return false;
    return names.every(name => fs.existsSync(path.join(projectPath, 'node_modules', name, 'package.json')));
  } catch {
    return false;
  }
}

/**
 * `ok`: pnpm install succeeded. `partial`: pnpm exited non-zero but every declared dependency is in
 * node_modules (pnpm 11 fails an install whose dependency build scripts it ignored, after installing
 * them): the project is usable, so creation goes on with a precise warning instead of failing.
 */
export type InstallOutcome = 'ok' | 'partial';

export async function installDependencies(
  projectPath: string,
  locale: Locale = 'zh-CN',
  run: (command: string, cwd: string) => void = (command, cwd) => { execSync(command, { cwd, stdio: 'inherit' }); },
  /** Pauses before further attempts when the declared dependencies are not all installed. */
  retryDelaysMs: readonly number[] = [],
): Promise<InstallOutcome> {
  try {
    console.log(chalk.gray(wizardText(locale, "执行: pnpm install")));
    for (let attempt = 0; ; attempt += 1) {
      try {
        run('pnpm install', projectPath);
        break;
      } catch (error) {
        const delay = retryDelaysMs[attempt];
        if (delay === undefined || areDeclaredDependenciesInstalled(projectPath)) throw error;
        console.log(chalk.yellow(wizardText(locale, "刚发布的版本可能还没同步完，{v0} 秒后重试安装...", [String(Math.round(delay / 1000))])));
        await new Promise<void>(resolve => { setTimeout(resolve, delay); });
      }
    }
    console.log(chalk.green(wizardText(locale, "✓ 依赖安装成功！")));
    return 'ok';
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.log('');
    if (areDeclaredDependenciesInstalled(projectPath)) {
      const ignored = findIgnoredBuildPlaceholders(projectPath);
      console.log(chalk.yellow(wizardText(locale, "⚠ pnpm install 以非零状态退出，但项目依赖已全部安装，创建继续。")));
      if (ignored.length > 0) {
        console.log(chalk.yellow(wizardText(locale, "  原因：pnpm 跳过了这些依赖的构建脚本：{v0}（ERR_PNPM_IGNORED_BUILDS）。Console 终端需要 node-pty 的原生模块。", [ignored.join(', ')])));
        console.log(chalk.gray(wizardText(locale, "  修复：在 pnpm-workspace.yaml 的 allowBuilds 中把它们设为 true，然后运行：")));
      } else {
        console.log(chalk.gray(wizardText(locale, "  上方是 pnpm 的输出；修复后在项目目录重新运行：")));
      }
      console.log(chalk.cyan(`  cd ${path.basename(projectPath)}`));
      console.log(chalk.cyan('  pnpm install'));
      if (process.env.DEBUG) {
        console.log(chalk.gray(wizardText(locale, "错误详情: {v0}", [errorMessage])));
      }
      return 'partial';
    }
    console.log(chalk.yellow(wizardText(locale, "⚠ 依赖安装失败")));
    if (process.env.DEBUG) {
      console.log(chalk.gray(wizardText(locale, "错误详情: {v0}", [errorMessage])));
    }
    console.log(chalk.gray(wizardText(locale, "你可以稍后手动安装:")));
    console.log(chalk.cyan(`  cd ${path.basename(projectPath)}`));
    console.log(chalk.cyan('  pnpm install'));
    throw new Error(`pnpm install failed: ${errorMessage}`);
  }
}

/**
 * 安装后自检：复用项目内刚装好的 @zhin.js/cli 的 `zhin doctor`
 *（Node 版本 / pnpm / 配置 / Console 登录条件 / 端口占用，彩色 ✅/⚠️/❌ 输出）。
 * 自检失败（含 doctor 检出 error 的退出码）不阻断创建流程。
 */
export async function runPostInstallDoctor(projectPath: string, locale: Locale = 'zh-CN'): Promise<void> {
  console.log(chalk.blue(wizardText(locale, "🩺 安装后自检（zhin doctor）...")));
  console.log('');
  try {
    execSync('pnpm exec zhin doctor', {
      cwd: projectPath,
      stdio: 'inherit'
    });
  } catch {
    console.log('');
    console.log(chalk.yellow(wizardText(locale, "⚠ 自检发现问题（见上方 ❌/⚠️），可按提示修复后重新运行:")));
    console.log(chalk.cyan(`  cd ${path.basename(projectPath)}`));
    console.log(chalk.cyan('  pnpm exec zhin doctor'));
  }
}
/** `x.y.z` of a version (no prerelease or build). */
function releaseTuple(version: string): string {
  return version.replace(/[-+].*$/u, '');
}

/**
 * Whether `version` satisfies a scaffold range (`^x.y.z`, `~x.y.z`, `x.y.z`) the way semver does:
 * `^0.y.z` stays within the minor, `^0.0.z` is that patch only, and a prerelease matches only a
 * range whose base is a prerelease of the same `x.y.z`.
 */
function satisfiesScaffoldRange(version: string, operator: string, base: string): boolean {
  if ((compareReleaseVersions(version, base) ?? -1) < 0) return false;
  if (version.includes('-') && !(base.includes('-') && releaseTuple(version) === releaseTuple(base))) return false;
  if (operator === '') return compareReleaseVersions(version, base) === 0;
  const [major, minor, patch] = releaseTuple(base).split('.').map(Number) as [number, number, number];
  const upper = operator === '~' ? `${major}.${minor + 1}.0`
    : major > 0 ? `${major + 1}.0.0`
    : minor > 0 ? `0.${minor + 1}.0`
    : `0.0.${patch + 1}`;
  // Below the upper bound, prereleases of it included (they sort below it).
  return (compareReleaseVersions(version, `${upper}-0`) ?? 1) < 0;
}

/**
 * The target of a scaffold range (`^x.y.z`, `~x.y.z`, `x.y.z`, `latest`, `*`), like pnpm resolves
 * it: `latest` when the range admits it, else the newest published release in range not above
 * `latest`; nothing to compare for another range.
 */
function scaffoldRangeTarget(range: string | undefined, info: RegistryReleaseInfo): string | undefined {
  const latest = info.tags.latest;
  if (!latest || range === undefined) return undefined;
  const spec = range.trim();
  if (spec === 'latest' || spec === '*' || spec === '') return latest;
  const match = /^([\^~]?)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u.exec(spec);
  if (!match) return undefined;
  const [, operator, base] = match as unknown as [string, string, string];
  if (satisfiesScaffoldRange(latest, operator, base)) return latest;
  let best: string | undefined;
  for (const version of Object.keys(info.time)) {
    if (compareReleaseVersions(version, version) !== 0 || (compareReleaseVersions(version, latest) ?? 1) > 0) continue;
    if (!satisfiesScaffoldRange(version, operator, base)) continue;
    if (best === undefined || (compareReleaseVersions(version, best) ?? 0) > 0) best = version;
  }
  return best;
}

/** Published after everything else a project needs (scripts/ci/publish-in-dependency-order.mjs). */
const PUBLISHED_LAST = /^@zhin\.js\/(?:cli|agent|adapter-.+)$/u;

/**
 * A release reaches npm package by package, `create-zhin-app` before the stack it installs. Until
 * the rest is there the install fails, or mixes two releases that do not start together. So before
 * the install, wait until npm serves the declared versions of the packages published last. A
 * registry that cannot be reached, or that is still behind after `timeoutMs`, leaves the outcome to
 * pnpm; this never fails the scaffold. Returns whether a release was in progress.
 */
export async function waitForScaffoldRelease(
  projectPath: string,
  locale: Locale = 'zh-CN',
  options: {
    readonly lookup?: RegistryReleaseLookup;
    readonly sleep?: (ms: number) => Promise<void>;
    /** Default 20 minutes. */
    readonly timeoutMs?: number;
    readonly pollMs?: number;
  } = {},
): Promise<boolean> {
  const lookup = options.lookup ?? npmRegistryReleaseLookup(projectPath);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); }));
  const pollMs = options.pollMs ?? 15_000;
  const attempts = Math.ceil((options.timeoutMs ?? 20 * 60_000) / pollMs);
  let waited = false;
  try {
    const { dependencies = {} } = fs.readJsonSync(path.join(projectPath, 'package.json')) as { dependencies?: Record<string, string> };
    let pending = Object.keys(dependencies).filter(name => PUBLISHED_LAST.test(name));
    for (let attempt = 0; attempt <= attempts; attempt += 1) {
      const missing = await Promise.all(pending.map(async (name) => {
        const base = /^\^(\d+\.\d+\.\d+)$/u.exec(dependencies[name]!)?.[1];
        const info = base ? await lookup(name, { timeoutMs: 10_000 }) : undefined;
        // No answer: nothing to wait for on the first look, a passing failure once a release was seen.
        if (!info) return base !== undefined && info === undefined && waited;
        // Behind: not published yet and `latest` is older. Anything else is not a release in progress.
        return info.time[base!] === undefined && (compareReleaseVersions(info.tags.latest ?? base!, base!) ?? 0) < 0;
      }));
      pending = pending.filter((_, index) => missing[index]);
      if (pending.length === 0) return waited;
      if (!waited) console.log(chalk.yellow(wizardText(locale, "新版本正在发布到 npm，还差 {v0}。通常几分钟内完成，正在等待，完成后会自动继续安装...", [pending.join(', ')])));
      waited = true;
      if (attempt < attempts) await sleep(pollMs);
    }
    console.log(chalk.yellow(wizardText(locale, "等了很久，npm 上仍没有 {v0} 的新版本，这次发布可能中断了。下面的安装如果失败，请稍后重试。", [pending.join(', ')])));
  } catch {
    // pnpm reports what is wrong with the project or the registry.
  }
  return waited;
}

/**
 * #1250 release-cooldown-invisible: after the scaffold's install, the Zhin packages pnpm installed
 * below the registry's `latest` (within their declared range), printed with the reason —
 * typically pnpm 11's release cooldown holding back a release younger than a day — and how to
 * upgrade now. A registry that cannot be reached prints nothing; this never fails the scaffold.
 */
export async function reportScaffoldReleaseShortfalls(
  projectPath: string,
  locale: Locale = 'zh-CN',
  options: {
    readonly lookup?: RegistryReleaseLookup;
    readonly cooldownMinutes?: number;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
    /** Whole-check deadline (default 10 s, as for the CLI). */
    readonly deadlineMs?: number;
  } = {},
): Promise<ReleaseShortfall[]> {
  const log = options.log ?? ((line: string) => console.log(line));
  let rows: ReleaseShortfall[];
  try {
    const pkg = fs.readJsonSync(path.join(projectPath, 'package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const declared = new Map(Object.entries({ ...pkg.devDependencies, ...pkg.dependencies }).filter(([name]) => isZhinReleasePackage(name)));
    const items: ReleaseCheckItem[] = [...declared.keys()].map((name) => {
      let installed: string | undefined;
      try { installed = (fs.readJsonSync(path.join(projectPath, 'node_modules', name, 'package.json')) as { version?: string }).version; } catch { installed = undefined; }
      return { name, installed };
    });
    if (!items.some(item => item.installed !== undefined)) return [];
    log(chalk.gray(releaseCheckProgress(locale)));
    // The same cooldown rule as the CLI and the Console (pnpm-workspace.yaml, the pinned pnpm, .npmrc for pnpm 10).
    const cooldown = readProjectReleaseCooldown(projectPath);
    rows = await findReleaseShortfalls(items, {
      lookup: options.lookup ?? npmRegistryReleaseLookup(projectPath),
      cooldownMinutes: options.cooldownMinutes ?? cooldown.minutes,
      excludes: cooldown.excludes,
      resolveTarget: (item, info) => scaffoldRangeTarget(declared.get(item.name), info),
      ...(options.now ? { now: options.now } : {}),
      ...(options.deadlineMs !== undefined ? { deadlineMs: options.deadlineMs } : {}),
    });
  } catch {
    return [];
  }
  if (rows.length === 0) return rows;
  const migrateCommand = `cd ${path.basename(projectPath)} && pnpm exec zhin migrate`;
  log(chalk.yellow(`⚠ ${releaseShortfallHeader(rows.length, locale)}`));
  for (const line of formatReleaseShortfalls(rows, locale, { migrateCommand, ...(options.now ? { now: options.now } : {}) })) log(chalk.yellow(`  - ${line}`));
  return rows;
}

import type { Locale } from '@zhin.js/plugin-runtime';
import {
  DEFAULT_RELEASE_COOLDOWN_MINUTES,
  compareReleaseVersions,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  isZhinReleasePackage,
  npmRegistryReleaseLookup,
  releaseShortfallHeader,
  wizardText,
  type RegistryReleaseInfo,
  type RegistryReleaseLookup,
  type ReleaseCheckItem,
  type ReleaseShortfall,
} from '@zhin.js/scaffold-wizard';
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
): Promise<InstallOutcome> {
  try {
    console.log(chalk.gray(wizardText(locale, "执行: pnpm install")));
    run('pnpm install', projectPath);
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
/**
 * The release cooldown (minutes) pnpm applies in the new project: a top-level `minimumReleaseAge`
 * in its `pnpm-workspace.yaml`, else pnpm 11's one-day default when `packageManager` pins pnpm 11+
 * (or nothing), else 0.
 */
export function scaffoldReleaseCooldownMinutes(projectPath: string): number {
  try {
    const workspace = fs.readFileSync(path.join(projectPath, 'pnpm-workspace.yaml'), 'utf8');
    const match = /^minimumReleaseAge:\s*['"]?(\d+)['"]?\s*(?:#.*)?$/mu.exec(workspace);
    if (match) return Number(match[1]);
  } catch { /* no workspace file */ }
  try {
    const manager = (fs.readJsonSync(path.join(projectPath, 'package.json')) as { packageManager?: unknown }).packageManager;
    if (typeof manager === 'string') {
      const [name, version] = manager.split('@');
      return name === 'pnpm' && Number.parseInt(version ?? '', 10) >= 11 ? DEFAULT_RELEASE_COOLDOWN_MINUTES : 0;
    }
  } catch { /* unreadable manifest */ }
  return DEFAULT_RELEASE_COOLDOWN_MINUTES;
}

/** `latest` when a scaffold range (`^x.y.z`, `~x.y.z`, `x.y.z`, `latest`, `*`) admits it; otherwise nothing to compare. */
function scaffoldRangeTarget(range: string | undefined, info: RegistryReleaseInfo): string | undefined {
  const latest = info.tags.latest;
  if (!latest || range === undefined) return undefined;
  const spec = range.trim();
  if (spec === 'latest' || spec === '*' || spec === '') return latest;
  const match = /^([\^~]?)(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/u.exec(spec);
  if (!match) return undefined;
  const [, operator, major, minor] = match;
  const base = spec.slice(operator!.length);
  const [lMajor, lMinor] = latest.split('.');
  if ((compareReleaseVersions(latest, base) ?? -1) < 0) return undefined;
  if (operator === '') return undefined;
  if (operator === '~') return lMajor === major && lMinor === minor ? latest : undefined;
  // `^0.y.z` stays within the minor, `^x.y.z` within the major.
  if (major === '0') return lMajor === '0' && lMinor === minor ? latest : undefined;
  return lMajor === major ? latest : undefined;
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
  options: { readonly lookup?: RegistryReleaseLookup; readonly cooldownMinutes?: number; readonly now?: () => number; readonly log?: (line: string) => void } = {},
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
    if (items.length === 0) return [];
    rows = await findReleaseShortfalls(items, {
      lookup: options.lookup ?? npmRegistryReleaseLookup(projectPath, 8_000),
      cooldownMinutes: options.cooldownMinutes ?? scaffoldReleaseCooldownMinutes(projectPath),
      resolveTarget: (item, info) => scaffoldRangeTarget(declared.get(item.name), info),
      ...(options.now ? { now: options.now } : {}),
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

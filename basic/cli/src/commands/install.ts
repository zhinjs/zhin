import { Command } from 'commander';
import { formatCompact } from '@zhin.js/logger';
import { logger } from '../utils/logger.js';
import { isCliVerbose } from '../utils/cli-flags.js';
import { output } from '../utils/output.js';
import fs from 'fs-extra';
import path from 'path';
import inquirer from 'inquirer';
import { nonInteractiveMessage, stdinIsInteractive } from '../utils/interactive.js';
import { execFileSync } from 'node:child_process';
import { PluginManagementWorkflow, installSavesExact } from '@zhin.js/gateway/plugin-management';
import { ignoredBuildsHint, PackageNotFoundError } from '@zhin.js/gateway/onboarding';
import { configurationHints, probeGateway, runPackageOperationViaGateway } from '../utils/gateway.js';
import { projectReleaseCheck } from '../utils/release-shortfalls.js';
import { locateProjectRoot, requireProjectRoot } from '../utils/project-root.js';
import {
  applyProjectConfigPlan,
  createProjectConfigPlan,
  loadProjectConfig,
  packageToInstanceKey,
  renderProjectConfigPatch,
} from 'create-zhin-app/wizard';

interface InstallOptions {
  saveDev?: boolean;
  global?: boolean;
  enable?: boolean;
  dryRun?: boolean;
}

interface EnablePluginResult {
  status: 'enabled' | 'already-enabled' | 'missing-config' | 'unsupported-config';
  configFile?: string;
  pluginName?: string;
  message: string;
  patch?: string;
}

/**
 * 安装插件的核心逻辑
 */
async function installPluginAction(plugin: string, options: InstallOptions) {
  // #1250 cli-install-no-project-check: outside a project (or from a sub-directory) the package
  // transaction failed after creating a stray `.zhin/`; refuse first. `-g` needs no project.
  if (!options.global) {
    const project = requireProjectRoot(process.cwd(), { command: installRerunCommand(plugin, options) });
    if (!project.ok) {
      logger.error(project.message);
      process.exitCode = 1;
      return;
    }
  }
  try {
    let pluginToInstall = plugin;

    // 如果没有指定插件，交互式输入
    if (!pluginToInstall) {
      if (!stdinIsInteractive()) {
        logger.error(nonInteractiveMessage('交互式输入插件名称', '请直接传入插件名称或 git 地址：zhin install <plugin>'));
        process.exit(1);
      }
      const { input } = await inquirer.prompt([
        {
          type: 'input',
          name: 'input',
          message: '请输入插件名称或 git 地址:',
          validate: (input: string) => {
            if (!input.trim()) {
              return '插件名称或地址不能为空';
            }
            return true;
          }
        }
      ]);
      pluginToInstall = input;
    }

    // 判断插件类型
    const pluginType = detectPluginType(pluginToInstall);
    
    // Internal diagnostics (#1250 install-failure-debug-lines): only with --verbose.
    if (isCliVerbose()) {
      logger.info(formatCompact( { cmd: 'install', op: 'detect', type: pluginType }));
      logger.info(formatCompact( { cmd: 'install', op: 'install', package: pluginToInstall }));
      output.line();
    }

    // 构建安装命令
    const installArgs = buildInstallArgs(pluginToInstall, pluginType, options);

    const pluginName = resolvePluginNameForEnable(pluginToInstall, pluginType, process.cwd());
    const shouldEnable = options.enable !== false && !options.global;
    if (options.saveDev && shouldEnable) throw new Error('--save-dev 不能自动启用 Runtime 插件，请改用生产依赖或加 --no-enable');
    const enablePreview = shouldEnable && pluginName
      ? previewEnablePlugin(process.cwd(), pluginName)
      : undefined;

    if (enablePreview?.status === 'unsupported-config') {
      throw new Error(enablePreview.message);
    }

    if (options.dryRun) {
      output.line('🧪 dry-run：不会安装依赖，也不会修改配置。');
      if (shouldEnable && pluginName === '@zhin.js/agent') {
        output.line('将安装: @zhin.js/agent 及 AI 依赖（ai、zod、@zhin.js/tool；已安装的跳过）');
        output.line('将启用 AI: 合并 package.json 的 zhin.features，并在配置文件写入 ai 段（已有的 ai 段保留，只开启 enabled）');
        return;
      }
      output.line(`将执行: pnpm ${installArgs.join(' ')}`);
      if (shouldEnable && pluginName && enablePreview) {
        output.line(`将启用: ${enablePreview.message}`);
        output.line(`将声明插件实例: ${packageToInstanceKey(pluginName)} → ${pluginName}（按现有配置协议写入）`);
        if (enablePreview.patch) {
          output.line();
          output.line(enablePreview.patch);
        }
      }
      return;
    }

    // Through a running gateway the transaction prints its own phases instead (ADR 0054 §6).
    const viaGateway = !options.dryRun && !options.global && Boolean(pluginName) && Boolean(await probeGateway({ root: process.cwd() }));
    if (!viaGateway) {
      output.line(`执行命令: pnpm ${installArgs.join(' ')}`);
      output.line();
    }

    if (options.global) {
      execFileSync('pnpm', installArgs, { cwd: process.cwd(), stdio: 'inherit' });
      logger.success('✓ 全局依赖安装完成（未挂载到项目 Runtime）');
      return;
    }
    if (!pluginName) throw new Error('无法确定包名，请使用 npm 包名或带 package.json 的本地目录');
    // ADR 0054 §6: with a running gateway the transaction goes through it (instance stopped
    // while the package manager runs, rolled back on failure).
    if (viaGateway) {
      const registrySpec = pluginType === 'npm' && !pluginToInstall.startsWith('.') && !pluginToInstall.startsWith('file:') && !path.isAbsolute(pluginToInstall);
      if (!registrySpec || options.saveDev) {
        throw new Error('网关正在运行：经网关只能安装 npm 注册表包（不支持 git / 本地路径 / --save-dev）；请先 zhin stop 再安装');
      }
      const packages = [pluginToInstall.replace(/^npm:/u, '')];
      // #1250 release-cooldown-invisible: name the package when pnpm's release cooldown kept it below latest.
      const result = await runPackageOperationViaGateway({ root: process.cwd() }, {
        operation: 'install', packages, enable: shouldEnable,
      }, undefined, { releaseCheck: projectReleaseCheck(process.cwd(), { operation: 'install', packages }, { gatewayRunning: true }) });
      if (!result.ok) process.exit(1);
      return;
    }
    let ignoredBuilds: string[] | undefined;
    const result = await new PluginManagementWorkflow(process.cwd(), { onIgnoredBuilds: names => { (ignoredBuilds ??= []).push(...names); } }).install(
      pluginType === 'npm' && !pluginToInstall.startsWith('.') && !pluginToInstall.startsWith('file:') && !path.isAbsolute(pluginToInstall)
        ? pluginToInstall : pluginName,
      undefined, undefined,
      { enable: shouldEnable, saveDev: options.saveDev, source: installArgs.at(-1) },
    );
    // #1250 release-cooldown-invisible: the installed version against latest (or the version asked
    // for) before saying「完成」— the same head / details split as the gateway path.
    const check = pluginType === 'npm' && registryInstallSpec(pluginToInstall)
      ? await projectReleaseCheck(process.cwd(), { operation: 'install', packages: [pluginToInstall] })(line => output.line(`  · ${line}`)).catch(() => undefined)
      : undefined;
    const rendered = directInstallResult(`${result.state.packageName}@${result.state.version ?? 'unknown'}`, check);
    if (rendered.done) logger.success(rendered.head);
    else output.line(rendered.head);
    for (const line of rendered.details) process.stderr.write(`${line}\n`);
    if (ignoredBuilds) output.line(`! ${ignoredBuildsHint([...new Set(ignoredBuilds)])}`);
    output.line(`插件状态: ${result.state.status}${result.state.status === 'unknown' ? '（安装时不读取运行中的实例，是否已生效未知）' : ''}；功能验证: ${result.state.verification}`);
    if (pluginName === '@zhin.js/agent' && shouldEnable) output.line('AI 已启用：启动后在 Console「AI 中心」添加模型和密钥。');
    else if (!result.state.plugin) output.line('该包是普通依赖，不会挂载到 Plugin Runtime。');
    if (result.needsConfiguration) for (const line of configurationHints([result.needsConfiguration])) output.line(line);
    if (result.state.status === 'missing-config') output.line('运行 zhin setup 补齐配置和环境变量，再应用。');
    if (result.restartRequired) output.line('配置就绪后启动/重启 Host，再用 packages status 检查当前 generation。');

  } catch (error: unknown) {
    // A registry 404 says so on its own: nothing was installed, so the workflow's "files were not
    // rolled back" note does not apply (#1250 install-failure-debug-lines).
    const reason = error instanceof Error && error.cause instanceof PackageNotFoundError ? error.cause : error;
    logger.error(`安装插件失败: ${reason instanceof Error ? reason.message : String(reason)}`);
    process.exit(1);
  }
}

/**
 * `zhin install …` with the arguments given, for re-running it at the project root. A relative
 * local path (`./foo`, `file:../foo`) is rewritten relative to that root so it names the same directory.
 */
export function installRerunCommand(plugin: string | undefined, options: InstallOptions, cwd = process.cwd()): string[] {
  return [
    'zhin', 'install',
    ...(plugin ? [rebaseLocalSpec(plugin, cwd, locateProjectRoot(cwd))] : []),
    ...(options.saveDev ? ['--save-dev'] : []),
    ...(options.enable === false ? ['--no-enable'] : []),
    ...(options.dryRun ? ['--dry-run'] : []),
  ];
}

/** A relative local path spec (`.`, `./x`, `../x`, `file:./x`) as seen from `root` instead of `cwd`. */
function rebaseLocalSpec(spec: string, cwd: string, root: string | undefined): string {
  if (!root) return spec;
  const prefix = spec.startsWith('file:') ? 'file:' : '';
  const target = spec.slice(prefix.length);
  if (target !== '.' && target !== '..' && !/^\.\.?[\\/]/u.test(target)) return spec;
  const relative = path.relative(root, path.resolve(cwd, target)).split(path.sep).join('/');
  return `${prefix}${relative === '' ? '.' : relative === '..' || relative.startsWith('../') ? relative : `./${relative}`}`;
}

export const installCommand = new Command('install')
  .description('安装插件（npm 包或 git 仓库）')
  .argument('[plugin]', '插件名称或 git 地址')
  .option('-D, --save-dev', '安装到 devDependencies（默认 dependencies）', false)
  .option('-g, --global', '全局安装', false)
  .option('--no-enable', '只安装依赖，不自动写入 zhin.config')
  .option('--dry-run', '打印将要执行的安装和配置改动，不写入文件')
  .action(installPluginAction);

/** An npm registry spec (`name`, `name@version`, `npm:name`), not a local path or `file:`. */
function registryInstallSpec(spec: string): boolean {
  return !spec.startsWith('.') && !spec.startsWith('file:') && !path.isAbsolute(spec);
}

/**
 * 检测插件类型
 */
export function detectPluginType(plugin: string): 'npm' | 'git' | 'github' | 'gitlab' | 'bitbucket' {
  // Git 协议
  if (plugin.startsWith('git://') || plugin.startsWith('git+')) {
    return 'git';
  }

  // HTTPS/SSH git 地址
  if (plugin.includes('github.com') || plugin.includes('gitlab.com') || plugin.includes('bitbucket.org')) {
    if (plugin.includes('github.com')) return 'github';
    if (plugin.includes('gitlab.com')) return 'gitlab';
    if (plugin.includes('bitbucket.org')) return 'bitbucket';
    return 'git';
  }

  // GitHub 简写 (user/repo)
  if (/^[\w-]+\/[\w-]+$/.test(plugin)) {
    return 'github';
  }

  // 默认为 npm 包
  return 'npm';
}

/**
 * 检查是否在 workspace root
 */
function isWorkspaceRoot(): boolean {
  try {
    const cwd = process.cwd();
    const pkgJsonPath = path.join(cwd, 'package.json');
    const workspacePath = path.join(cwd, 'pnpm-workspace.yaml');
    
    // 检查是否存在 pnpm-workspace.yaml
    if (!fs.existsSync(workspacePath)) {
      return false;
    }
    
    // 检查 package.json 是否存在
    if (!fs.existsSync(pkgJsonPath)) {
      return false;
    }
    
    const pkgJson = fs.readJsonSync(pkgJsonPath);
    
    // 如果 package.json 有 workspaces 字段或者存在 pnpm-workspace.yaml，
    // 并且 package.json 中没有明确表示这是一个子包（没有 workspace:* 依赖），
    // 则认为当前在 workspace root
    return true;
  } catch (error) {
    return false;
  }
}

function readProjectManifest(): Record<string, Record<string, string>> | undefined {
  try {
    const manifest = fs.readJsonSync(path.join(process.cwd(), 'package.json')) as unknown;
    return manifest && typeof manifest === 'object' ? manifest as Record<string, Record<string, string>> : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 构建安装命令参数数组（不包含 pnpm 本身）
 */
export function buildInstallArgs(plugin: string, type: string, options: InstallOptions): string[] {
  const parts = ['add'];

  // 添加保存选项
  if (options.saveDev) {
    parts.push('-D');
  }

  if (options.global) {
    parts.push('-g');
  } else if (isWorkspaceRoot()) {
    // 如果在 workspace root 且不是全局安装，添加 -w 标志
    parts.push('-w');
  }

  // 处理不同类型的插件
  let packageSpec = plugin;

  switch (type) {
    case 'github':
      // 如果是简写形式，转换为完整 GitHub URL
      if (/^[\w-]+\/[\w-]+$/.test(plugin)) {
        packageSpec = `github:${plugin}`;
      } else if (!plugin.startsWith('git+') && !plugin.startsWith('https://')) {
        packageSpec = `git+${plugin}`;
      }
      break;

    case 'gitlab':
      if (!plugin.startsWith('git+') && !plugin.startsWith('https://')) {
        packageSpec = `git+${plugin}`;
      }
      break;

    case 'bitbucket':
      if (!plugin.startsWith('git+') && !plugin.startsWith('https://')) {
        packageSpec = `git+${plugin}`;
      }
      break;

    case 'git':
      // Git URL 直接使用
      break;

    case 'npm':
    default:
      // npm 包名直接使用；项目里的 zhin 依赖都锁了精确版本、请求本身没写范围时跟随这种写法（#1250，规则见 installSavesExact）
      if (!options.global && installSavesExact(plugin, readProjectManifest())) {
        parts.push('--save-exact');
      }
      break;
  }

  parts.push(packageSpec);

  return parts;
}

/**
 * 提取插件名称
 */
export function extractPluginName(plugin: string, type: string): string | null {
  switch (type) {
    case 'npm':
      return stripNpmVersion(plugin);

    case 'github':
    case 'gitlab':
    case 'bitbucket':
      // 从 git URL 中提取仓库名
      const repoMatch = plugin.match(/\/([^/]+?)(\.git)?$/);
      if (repoMatch) {
        return repoMatch[1];
      }
      // 简写形式 user/repo
      if (/^[\w-]+\/([\w-]+)$/.test(plugin)) {
        return plugin.split('/')[1];
      }
      return null;

    case 'git':
      // 从 git URL 中提取仓库名
      const gitMatch = plugin.match(/\/([^/]+?)(\.git)?$/);
      if (gitMatch) {
        return gitMatch[1];
      }
      return null;

    default:
      return null;
  }
}

export function resolvePluginNameForEnable(plugin: string, type: string, cwd: string): string | null {
  if (type === 'npm') {
    const localName = readLocalPackageName(plugin, cwd);
    if (localName) return localName;
  }
  return extractPluginName(plugin, type);
}

export function stripNpmVersion(spec: string): string {
  const normalized = spec.replace(/^npm:/, '');
  if (normalized.startsWith('@')) {
    const slashIndex = normalized.indexOf('/');
    if (slashIndex < 0) return normalized;
    const versionIndex = normalized.indexOf('@', slashIndex + 1);
    return versionIndex > 0 ? normalized.slice(0, versionIndex) : normalized;
  }
  const versionIndex = normalized.indexOf('@');
  return versionIndex > 0 ? normalized.slice(0, versionIndex) : normalized;
}

function readLocalPackageName(spec: string, cwd: string): string | null {
  const localSpec = spec.startsWith('file:') ? spec.slice('file:'.length) : spec;
  if (!localSpec.startsWith('.') && !path.isAbsolute(localSpec)) return null;

  const packageDir = path.resolve(cwd, localSpec);
  const packageJsonPath = path.join(packageDir, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    try {
      const pkg = fs.readJsonSync(packageJsonPath) as { name?: unknown };
      if (typeof pkg.name === 'string' && pkg.name.trim().length > 0) {
        return pkg.name;
      }
    } catch {
      return path.basename(packageDir);
    }
  }
  return path.basename(packageDir);
}

export function previewEnablePlugin(cwd: string, pluginName: string): EnablePluginResult {
  const loaded = loadProjectConfig(cwd);
  if (loaded.status === 'missing') {
    return {
      status: 'missing-config',
      pluginName,
      message: `未找到 Root YAML/JSON 配置文件；将提示手动添加 ${pluginName}`,
    };
  }
  if (loaded.status !== 'loaded') {
    return {
      status: 'unsupported-config',
      configFile: loaded.configPath,
      pluginName,
      message: loaded.message
        ? `${loaded.message}；无法自动启用 ${pluginName}`
        : `${loaded.relativePath ?? 'zhin.config'} 暂不支持自动写入；无法自动启用 ${pluginName}`,
    };
  }

  const plan = createProjectConfigPlan({ loaded, enablePlugins: [pluginName] });
  const alreadyEnabled = !plan.changed;
  return {
    status: alreadyEnabled ? 'already-enabled' : 'enabled',
    configFile: loaded.configPath,
    pluginName,
    message: alreadyEnabled
      ? `${pluginName} 已在 ${loaded.relativePath} 中启用`
      : `将在 ${loaded.relativePath} 的 plugins 中添加 ${pluginName}`,
    patch: alreadyEnabled ? undefined : renderProjectConfigPatch(plan),
  };
}

export async function enablePluginInProjectConfig(cwd: string, pluginName: string): Promise<EnablePluginResult> {
  const preview = previewEnablePlugin(cwd, pluginName);
  if (preview.status !== 'enabled' || !preview.configFile) return preview;

  const loaded = loadProjectConfig(cwd, preview.configFile);
  const plan = createProjectConfigPlan({ loaded, enablePlugins: [pluginName] });
  await applyProjectConfigPlan(plan);

  return {
    ...preview,
    message: `已在 ${path.basename(preview.configFile)} 中启用 ${pluginName}`,
  };
}

/**
 * `zhin add <包名>` 以前是 `zhin install` 的别名：保留为旧写法，提示后把原参数（含选项）交给 install。
 * 生成能力文件用 `zhin create`，创建插件用 `zhin new`。
 */
export const addAliasCommand = new Command('add')
  .description('旧写法，等同 zhin install（生成能力文件用 zhin create）')
  .argument('[args...]')
  .allowUnknownOption()
  .helpOption(false)
  .action(async (_args: string[], _options: unknown, command: Command) => {
    logger.warn('zhin add 是 zhin install 的旧写法，这次按安装处理；以后请用 zhin install <包名>（生成命令等文件用 zhin create）');
    await installCommand.parseAsync(command.args, { from: 'user' });
  });

/**
 * The head and stderr details of a direct (no gateway) install: "✓ 依赖安装完成" only when nothing
 * fell short, else "! 依赖安装部分完成" with the release check's lines as details (#1250).
 */
export function directInstallResult(
  installed: string,
  check?: { readonly shortfalls: readonly unknown[]; readonly locale: string; readonly lines: readonly string[] },
): { readonly done: boolean; readonly head: string; readonly details: readonly string[] } {
  if (!check?.shortfalls.length) return { done: true, head: `✓ 依赖安装完成：${installed}`, details: [] };
  return {
    done: false,
    head: check.locale === 'en' ? `! Dependency installed, partly done: ${installed}` : `! 依赖安装部分完成：${installed}`,
    details: check.lines,
  };
}

import { Command } from 'commander';
import inquirer from 'inquirer';
import { stdinIsInteractive } from '../utils/interactive.js';
import fs from 'fs-extra';
import path from 'path';
import { logger } from '../utils/logger.js';
import { requireProjectRoot } from '../utils/project-root.js';
import { probeGateway, runPackageOperationViaGateway } from '../utils/gateway.js';
import type { UninstallPresence } from '@zhin.js/gateway/plugin-management';

/** ADR 0054 §6: with a running gateway, uninstall through it; false when no gateway runs. */
async function uninstallViaGateway(cwd: string, name: string, removeDependency: boolean): Promise<boolean> {
  if (!await probeGateway({ root: cwd })) return false;
  const result = await runPackageOperationViaGateway({ root: cwd }, { operation: 'uninstall', packages: [name], removeDependency });
  if (!result.ok) process.exit(1);
  return true;
}

/**
 * The local plugin directory (`./plugins/<name>`) after its instance is removed: `--remove-dir`
 * deletes it without asking; otherwise a terminal is asked (default: keep) and without one it is
 * kept (#1250).
 */
/**
 * Why `./plugins/<name>` must be kept, or `undefined` when it may be deleted: the name must be a single
 * path segment inside `./plugins`, and the project must no longer depend on the package that lives there
 * (a kept dependency or another instance would point at a deleted directory and break the next install).
 */
export function localPluginDirKeepReason(cwd: string, name: string): string | undefined {
  const pluginsRoot = path.resolve(cwd, 'plugins');
  const pluginDir = path.resolve(pluginsRoot, name);
  if (!name || name.includes('/') || name.includes('\\') || path.dirname(pluginDir) !== pluginsRoot) {
    return `"${name}" 不是 ./plugins 下的单个目录名`;
  }
  let packageName: string | undefined;
  try {
    const local = fs.readJsonSync(path.join(pluginDir, 'package.json'), { throws: false }) as { name?: unknown } | null;
    if (typeof local?.name === 'string') packageName = local.name;
  } catch { /* no package.json: nothing can depend on it by name */ }
  if (!packageName) return undefined;
  const root = fs.readJsonSync(path.join(cwd, 'package.json'), { throws: false }) as Record<string, unknown> | null;
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = root?.[field];
    if (deps && typeof deps === 'object' && packageName in (deps as Record<string, unknown>)) {
      return `package.json 仍依赖 ${packageName}（保留了依赖，或还有其他实例在用）`;
    }
  }
  return undefined;
}

async function removeLocalPluginDir(cwd: string, name: string, removeDir: boolean): Promise<void> {
  const pluginDir = path.join(cwd, 'plugins', name);
  const keepReason = localPluginDirKeepReason(cwd, name);
  if (keepReason) {
    if (removeDir) logger.warn(`未删除本地插件目录：${keepReason}`);
    return;
  }
  if (!fs.existsSync(pluginDir)) return;
  let remove = removeDir;
  if (!remove && !stdinIsInteractive()) {
    // No terminal to confirm on (#1250): keep the directory (the prompt's default) instead of waiting.
    logger.info(`已保留本地插件目录 "${pluginDir}"（非交互环境不询问；要删除请加 --remove-dir）`);
    return;
  }
  if (!remove) {
    const { confirmDelete } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'confirmDelete',
        message: `是否删除本地插件目录 "${pluginDir}"?`,
        default: false
      }
    ]);
    remove = confirmDelete === true;
  }
  if (remove) {
    await fs.remove(pluginDir);
    logger.success(`已删除插件目录 "${name}"`);
  }
}

interface UninstallOptions { removePkg?: boolean; removeDir?: boolean }

/**
 * #1250 cli-install-no-project-check: only at the project root. From a sub-directory with its own
 * `package.json` (e.g. `plugins/foo/`) the package transaction failed after creating a stray
 * `.zhin/`; `command` is the `zhin uninstall …` to re-run at the root.
 */
function requireProject(cwd: string, command: readonly string[]): void {
  const project = requireProjectRoot(cwd, { command });
  if (!project.ok) {
    logger.error(project.message);
    process.exit(1);
  }
}

/** The uninstall flags given, as written on the command line. */
function uninstallFlags(options: UninstallOptions): string[] {
  return [...(options.removePkg ? ['--remove-pkg'] : []), ...(options.removeDir ? ['--remove-dir'] : [])];
}

/** `zhin uninstall plugin <name>` and an auto-detected plugin. */
async function uninstallPlugin(cwd: string, name: string, options: UninstallOptions): Promise<void> {
  if (await uninstallViaGateway(cwd, name, options.removePkg === true)) {
    await removeLocalPluginDir(cwd, name, options.removeDir === true);
    return;
  }
  const { PluginManagementWorkflow } = await import('@zhin.js/gateway/plugin-management');
  await new PluginManagementWorkflow(cwd).uninstall(name, undefined, undefined, {removeDependency: options.removePkg === true});
  logger.success(`已移除插件实例 "${name}"${options.removePkg ? '（无其他引用时移除依赖）' : '（保留依赖）'}`);

  // 本地插件目录（./plugins/<name>）：--remove-dir 直接删除；否则默认不删，确认后删除
  await removeLocalPluginDir(cwd, name, options.removeDir === true);
}

/** `zhin uninstall adapter <name>` and an auto-detected adapter (`target` is the package or instance to remove). */
async function uninstallAdapter(cwd: string, name: string, target: string, options: UninstallOptions): Promise<void> {
  if (await uninstallViaGateway(cwd, target, options.removePkg === true)) return;
  const { PluginManagementWorkflow } = await import('@zhin.js/gateway/plugin-management');
  await new PluginManagementWorkflow(cwd).uninstall(target, undefined, undefined, {removeDependency: options.removePkg === true});
  logger.success(`已移除适配器实例 "${name}"${options.removePkg ? '（无其他引用时移除依赖）' : '（保留依赖）'}`);
}

/** The official adapter package a short adapter name stands for (`icqq` → `@zhin.js/adapter-icqq`). */
export function adapterPackageName(name: string): string {
  return name.startsWith('@') ? name : `@zhin.js/adapter-${name.replace(/^adapter-/, '')}`;
}

/**
 * What `zhin uninstall adapter <name>` removes: the name itself when it is a declared instance,
 * otherwise the official adapter package it stands for. The automatic form uses the same rule.
 */
export function adapterUninstallTarget(name: string, declared: boolean): string {
  return declared ? name : adapterPackageName(name);
}

export type UninstallTarget =
  | { readonly kind: 'plugin' | 'adapter'; readonly target: string }
  /** Both the name as written and the official adapter it could stand for are in the project. */
  | { readonly kind: 'ambiguous'; readonly adapterPackage: string; readonly adapterArgument: string }
  | { readonly kind: 'unknown' };

/** What an uninstall plan knows about one candidate name. */
export interface UninstallCandidate {
  readonly packageName?: string;
  readonly instanceKey?: string;
  readonly declared: boolean;
  /** `undefined` when there is nothing to uninstall under this name. */
  readonly presence?: UninstallPresence;
}

export interface UninstallLookup {
  /** The uninstall plan of one candidate; throws when the project cannot be read. */
  plan(name: string): Promise<UninstallCandidate>;
}

const ADAPTER_PACKAGE = /(?:^|\/)adapter-/u;

/**
 * `zhin uninstall <name>` (#1250 uninstall-package-arg-unknown-command): the name as written
 * (package name or instanceKey), or the official adapter it is short for. When both are in the
 * project and are different packages the name is ambiguous (#1250 b125): guessing could remove the
 * wrong one (a library `icqq` next to `@zhin.js/adapter-icqq`). `unknown` when the project has neither.
 */
export async function resolveUninstallTarget(name: string, lookup: UninstallLookup): Promise<UninstallTarget> {
  const adapterName = !name.startsWith('@') && !name.includes('/') ? adapterPackageName(name) : undefined;
  let literal: UninstallCandidate;
  // An unreadable project (ambiguous instance, legacy state, …) is reported by the uninstall itself.
  try { literal = await lookup.plan(name); } catch { return { kind: 'plugin', target: name }; }
  let adapter: UninstallCandidate | undefined;
  let adapterUnreadable = false;
  if (adapterName) {
    try { adapter = await lookup.plan(adapterName); } catch { adapterUnreadable = true; }
  }
  const adapterTarget = { kind: 'adapter' as const, target: adapterUninstallTarget(name, literal.declared && literal.packageName === adapterName) };
  if (literal.presence) {
    // The name is the adapter itself (its instanceKey), or there is no adapter to confuse it with.
    if (adapterName && literal.packageName === adapterName) return adapterTarget;
    if (adapter?.presence) {
      // A config section both names map to (`icqq:`) is the adapter's: the name as written only
      // competes with its own dependency or declaration.
      const ownsSomething = literal.presence !== 'config' || literal.instanceKey !== adapter.instanceKey;
      if (!ownsSomething) return adapterTarget;
      return { kind: 'ambiguous', adapterPackage: adapterName!, adapterArgument: literal.declared ? adapterName! : name };
    }
    return { kind: ADAPTER_PACKAGE.test(literal.packageName ?? name) ? 'adapter' : 'plugin', target: name };
  }
  if (adapter?.presence) return adapterTarget;
  if (adapterUnreadable) return { kind: 'adapter', target: adapterName! };
  return { kind: 'unknown' };
}

/** The error for a name `zhin uninstall <name>` cannot place, with the explicit forms. */
export function unknownUninstallTargetMessage(name: string): string[] {
  return [
    `${name} 没有安装（不是本项目的依赖，也不是已声明的插件实例），没有可卸载的内容`,
    `卸载插件：zhin uninstall plugin <包名或 instanceKey>`,
    `卸载适配器：zhin uninstall adapter <名字>（如 icqq，等同 @zhin.js/adapter-icqq）`,
    '查看已安装的插件：zhin packages list',
  ];
}

/** The error for a name that is both a package / instance of the project and an official adapter's short name. */
export function ambiguousUninstallTargetMessage(name: string, target: Extract<UninstallTarget, { kind: 'ambiguous' }>): string[] {
  return [
    `${name} 有歧义：本项目里既有 ${name}，也有适配器 ${target.adapterPackage}，没有卸载任何内容`,
    `卸载 ${name}：zhin uninstall plugin ${name}`,
    `卸载适配器 ${target.adapterPackage}：zhin uninstall adapter ${target.adapterArgument}`,
  ];
}

const pluginCommand = new Command('plugin')
  .description('卸载插件')
  .argument('<name>', '插件名称（npm 包名或 instanceKey）')
  .option('--remove-pkg', '同时从 package.json 中移除依赖')
  .option('--remove-dir', '同时删除本地插件目录 ./plugins/<name>，不再询问')
  .action(async (name: string, _options: UninstallOptions, command: Command) => {
    const cwd = process.cwd();
    const options = command.optsWithGlobals<UninstallOptions>();
    requireProject(cwd, ['zhin', 'uninstall', 'plugin', name, ...uninstallFlags(options)]);
    await uninstallPlugin(cwd, name, options);
  });

const adapterCommand = new Command('adapter')
  .description('卸载适配器')
  .argument('<name>', '适配器名称（如 icqq，或完整包名）')
  .option('--remove-pkg', '同时从 package.json 中移除依赖')
  .action(async (name: string, _options: UninstallOptions, command: Command) => {
    const cwd = process.cwd();
    const options = command.optsWithGlobals<UninstallOptions>();
    requireProject(cwd, ['zhin', 'uninstall', 'adapter', name, ...uninstallFlags({ removePkg: options.removePkg })]);
    const { PluginManagementWorkflow } = await import('@zhin.js/gateway/plugin-management');
    const direct = await new PluginManagementWorkflow(cwd).inspect(name);
    const target = adapterUninstallTarget(name, direct.declared);
    await uninstallAdapter(cwd, name, target, options);
  });

export const uninstallCommand = new Command('uninstall')
  .description('卸载插件或适配器：zhin uninstall <包名> 自动判断类型，也可写 zhin uninstall plugin|adapter <名字>（系统服务请用 zhin service uninstall）')
  .argument('[name]', '插件或适配器的包名 / instanceKey（自动判断类型）')
  .option('--remove-pkg', '同时从 package.json 中移除依赖')
  .option('--remove-dir', '插件：同时删除本地插件目录 ./plugins/<name>，不再询问')
  .action(async (name: string | undefined, options: UninstallOptions, command: Command) => {
    if (!name) {
      command.outputHelp({ error: true });
      process.exitCode = 1;
      return;
    }
    // `zhin uninstall help` is a request for help, like `zhin <command> help` elsewhere (#1250 b125).
    if (name === 'help') {
      command.outputHelp();
      return;
    }
    const cwd = process.cwd();
    requireProject(cwd, ['zhin', 'uninstall', name, ...uninstallFlags(options)]);
    const [{ PluginManagementWorkflow, uninstallPresence }, { declaredDependencyNames }] = await Promise.all([
      import('@zhin.js/gateway/plugin-management'), import('@zhin.js/gateway/packages'),
    ]);
    const workflow = new PluginManagementWorkflow(cwd);
    const dependencies = await declaredDependencyNames(cwd);
    const resolved = await resolveUninstallTarget(name, {
      plan: async candidate => {
        const plan = await workflow.planUninstall(candidate, { dependencies: 'skip' });
        return { ...plan, presence: uninstallPresence(candidate, plan, dependencies) };
      },
    });
    if (resolved.kind === 'unknown' || resolved.kind === 'ambiguous') {
      const lines = resolved.kind === 'unknown' ? unknownUninstallTargetMessage(name) : ambiguousUninstallTargetMessage(name, resolved);
      for (const line of lines) process.stderr.write(`${line}\n`);
      process.exitCode = 1;
      return;
    }
    if (resolved.kind === 'adapter') await uninstallAdapter(cwd, name, resolved.target, options);
    else await uninstallPlugin(cwd, resolved.target, options);
  })
  .addCommand(pluginCommand)
  .addCommand(adapterCommand);

import { PLUGIN_CATEGORIES } from '@zhin.js/plugin-runtime';
import { Command } from 'commander';
import { formatCompact } from '@zhin.js/logger';
import {
  installZhinPackage,
  listZhinPackageSkillRoots,
  readLock,
  removeZhinPackage,
  resolvePackagesRoot,
} from '../utils/zhin-packages.js';
import {
  adapterConfigHintForPackage,
  resolveInstallRoute,
  type ResolvedInstall,
} from '../utils/plugin-registry.js';
import {
  buildInstallArgs,
} from './install.js';
import { runPluginInfo, runPluginSearch } from './search.js';
import { logger } from '../utils/logger.js';
import { output } from '../utils/output.js';
import { formatVerificationPlan, type VerificationPlanView } from '../utils/verification-plan-format.js';
import { findProjectRoot, listProjectPackages, renderProjectPackages, type SkillPackEntry } from '../utils/project-packages.js';
import { PluginManagementWorkflow } from '@zhin.js/gateway/plugin-management';
import { ConsoleConnectionError, ConsoleRpcError, requestPluginConsole } from '../plugin-management/console-client.js';
import {
  ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION, HostConfigInvalidError, HostTargetError, loadHostHttpConfig, normalizeHostUrl, verifyHostProject,
} from '../utils/host-http.js';
import { findConfigFile } from '@zhin.js/gateway/project';
import { PLUGIN_RPC } from '@zhin.js/console-protocol';

const packagesCommand = new Command('packages')
  .description('已安装的包与插件状态，以及 zhin-package 技能包（ADR 0010）；安装 / 卸载 / 搜索插件用 zhin install / uninstall / search / info');

/**
 * ADR 0062 Q11: npm plugins are installed, searched and inspected with `zhin install` / `search` /
 * `info`; the `packages` copies forward to the same code and say so once (on stderr).
 */
function warnDuplicate(command: string, replacement: string): void {
  logger.warn(`zhin packages ${command} 已弃用，将在后续版本删除：请改用 ${replacement}（ADR 0062）`);
}

packagesCommand
  .command('search [keyword]')
  .description('（已弃用，改用 zhin search）搜索 Zhin.js 插件（npm registry）')
  .option('-c, --category <category>', `按分类搜索 (${PLUGIN_CATEGORIES.join('|')})`)
  .option('-l, --limit <number>', '限制结果数量', '20')
  .option('--official', '仅显示官方插件', false)
  .action((keyword: string | undefined, options: { category?: string; limit?: number; official?: boolean }) => {
    warnDuplicate('search', 'zhin search');
    return runPluginSearch(keyword, options);
  });

packagesCommand
  .command('info <name>')
  .description('（已弃用，改用 zhin info）查看插件详情（版本/描述/周下载量/依赖/homepage；官方适配器附配置入口）')
  .action((name: string) => {
    warnDuplicate('info', 'zhin info');
    return runPluginInfo(name);
  });

interface InstallOptions {
  local?: boolean;
  enable?: boolean;
  dryRun?: boolean;
}

packagesCommand
  .command('install <source>')
  .description('安装 npm:/git: 前缀的 zhin-package 技能包（npm 插件 / 适配器已弃用，改用 zhin install）')
  .option('-l, --local', '技能包安装到项目 .zhin/packages/')
  .option('--no-enable', '只安装依赖，不自动写入应用插件声明')
  .option('--dry-run', '打印将要执行的安装和配置改动，不写入文件')
  .action(async (source: string, opts: InstallOptions) => {
    const resolved = resolveInstallRoute(source);
    logger.info(formatCompact({ cmd: 'packages', op: 'install', route: resolved.route, package: resolved.package }));

    if (resolved.route === 'skill-pack') {
      // c) npm:/git: 前缀 → ADR 0010 技能包路径（现状不变）
      const target = installZhinPackage(source, { local: opts.local });
      console.log(`✅ 已安装到 ${target}`);
      const roots = listZhinPackageSkillRoots();
      if (roots.length > 0) {
        console.log('技能目录:');
        for (const r of roots) console.log(`  - ${r}`);
      }
      return;
    }

    warnDuplicate('install <npm 包>', `zhin install ${source}`);
    await installNpmPlugin(resolved, opts, source);
  });

/**
 * a/b) npm 插件安装：pnpm add → 判定是否 zhin 插件 → 提交应用实例声明与业务配置
 */
export async function installNpmPlugin(resolved: ResolvedInstall, opts: InstallOptions, source = resolved.package) {
  const cwd = process.cwd();
  const workflow = new PluginManagementWorkflow(cwd);
  if (opts.dryRun) {
    output.line('🧪 dry-run：不会安装依赖，也不会修改配置。');
    output.line(`将执行: pnpm ${buildInstallArgs(source, 'npm', {}).join(' ')}`);
    output.line(JSON.stringify(await workflow.planInstall(source, { enable: opts.enable }), null, 2));
    return;
  }
  const result = await workflow.install(source, undefined, undefined, { enable: opts.enable });
  logger.success(`✓ ${result.state.packageName}@${result.state.version ?? 'unknown'} 依赖安装完成`);
  output.line(`插件状态: ${result.state.status}${result.state.status === 'unknown' ? '（安装时不读取运行中的实例，是否已生效未知）' : ''}；功能验证: ${result.state.verification}`);
  if (result.restartRequired) output.line('配置就绪后启动/重启 Host，再检查当前 generation。');
  const hint = adapterConfigHintForPackage(resolved.package);
  if (hint) output.line(hint);
  if (resolved.adapter?.setupHint) output.line(resolved.adapter.setupHint);
}

interface LiveOptions { live?: string; tokenEnv?: string; allowUnverifiedHost?: boolean }

/**
 * `--live` is explicit; a loopback address must still be this project's gateway before the token goes
 * there (#1250). One that reports no project id is refused unless `--allow-unverified-host`.
 */
async function liveRequest<T>(live: string, request: Readonly<Record<string, unknown>>, options: LiveOptions): Promise<T> {
  if (findConfigFile(process.cwd())) {
    await verifyHostProject(normalizeHostUrl(live), process.cwd(), { allowUnverifiedHost: options.allowUnverifiedHost === true });
  }
  return requestPluginConsole<T>(live, request, options.tokenEnv);
}

/** Where an answer about the running instance came from. */
type InstanceAnswer<T> =
  | { readonly data: T; readonly live?: string; readonly viaGateway?: true }
  | { readonly unavailable: string };

/**
 * #1250 第 39 批：a request about the running instance. `--live` goes to that Host; without it, to
 * this project's gateway over its local socket, which forwards to the supervised instance (the
 * instance holds the current snapshot and generation). `unavailable` says why no instance answered.
 *
 * `mutation`: the request changes or runs something (apply / verify). Then only failures that prove
 * nothing reached the instance — no gateway, the socket refused, or the gateway answering
 * `requestOutcome: 'not-dispatched'` — count as `unavailable`; any other failure (a timeout or reset
 * after the request was sent, a rejected credential) is thrown as is, so the caller never reports
 * "nothing was executed" for a request whose outcome is unknown.
 */
async function askInstance<T>(request: Readonly<Record<string, unknown>>, options: LiveOptions, mutation = false): Promise<InstanceAnswer<T>> {
  if (options.live) return { data: await liveRequest<T>(options.live, request, options), live: options.live };
  let http: Awaited<ReturnType<typeof loadHostHttpConfig>>;
  try { http = await loadHostHttpConfig(process.cwd()); }
  catch (error) {
    if (error instanceof HostTargetError) return { unavailable: '本项目的网关未运行（zhin start 启动）' };
    if (error instanceof HostConfigInvalidError) return { unavailable: error.message };
    throw error;
  }
  if (!http?.fetch) return { unavailable: '当前目录不是 zhin 项目，找不到本项目的网关' };
  const gatewayFetch = http.fetch;
  // The gateway's own forward failures say whether the request reached the instance (ADR 0054 §3).
  let notDispatched: string | undefined;
  const fetch: typeof gatewayFetch = async (input, init) => {
    const response = await gatewayFetch(input, init);
    if (response.status >= 500) {
      const reply = await response.clone().json().catch(() => undefined) as { requestOutcome?: unknown; error?: unknown } | undefined;
      if (reply?.requestOutcome === 'not-dispatched') notDispatched = typeof reply.error === 'string' ? reply.error : `HTTP ${response.status}`;
    }
    return response;
  };
  try {
    return { data: await requestPluginConsole<T>(http.baseUrl, request, options.tokenEnv, {
      // Over the local socket a token is optional (the request runs as the local owner without one).
      token: (options.tokenEnv && options.tokenEnv !== 'ZHIN_CONSOLE_TOKEN' ? process.env[options.tokenEnv]?.trim() : undefined) || http.token,
      fetch,
    }), viaGateway: true };
  } catch (error) {
    // The instance's own refusal (unknown instance key, invalid request) is the answer.
    if (error instanceof ConsoleRpcError) throw error;
    if (notDispatched !== undefined) return { unavailable: `网关在运行，但实例没有接收请求（${notDispatched}）` };
    if (error instanceof ConsoleConnectionError) return { unavailable: '本项目的网关未运行（zhin start 启动）' };
    if (mutation) throw error;
    return { unavailable: `网关在运行，但实例没有给出结果（${error instanceof Error ? error.message : String(error)}）` };
  }
}

/** Requests that change or run something need an instance; there is no offline fallback. */
async function requireInstance<T>(request: Readonly<Record<string, unknown>>, options: LiveOptions): Promise<T> {
  const answer = await askInstance<T>(request, options, true);
  if ('unavailable' in answer) throw new Error(`没有连上运行中的实例：${answer.unavailable}；未执行任何操作。也可以加 --live <host-url> 指定 Host`);
  return answer.data;
}

packagesCommand
  .command('status <name>')
  .description('查看安装、声明、配置、当前 generation 与验证证据（默认经本项目网关读取运行中的实例）')
  .option('--live <host-url>', '从这个 Host 读取当前 generation；省略时经本项目网关读取，网关未运行时只检查本地文件')
  .option('--token-env <name>', 'Console token 所在环境变量', 'ZHIN_CONSOLE_TOKEN')
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .action(async (name: string, options: LiveOptions) => {
    const answer = await askInstance<PluginStatusView>({ type: PLUGIN_RPC.INSPECT, instanceKey: name }, options);
    if (!('unavailable' in answer)) {
      console.log(JSON.stringify(answer.data, null, 2));
      return;
    }
    const state = await new PluginManagementWorkflow(process.cwd()).inspect(name) as PluginStatusView;
    // Offline: only the files were checked. Say why no instance view is there.
    console.log(JSON.stringify(state.status === 'unknown'
      ? { ...state, statusReason: `${state.statusReason ?? '没有连上运行中的实例'}（${answer.unavailable}）` }
      : state, null, 2));
  });

/** The fields of `PluginManagementState` this command reads. */
interface PluginStatusView { readonly status: string; readonly statusReason?: string }

packagesCommand
  .command('apply <name>')
  .description('请求运行中的实例应用配置；返回申请结果，随后用 status 检查是否真正发布')
  .option('--live <host-url>', '运行中的 Host URL；省略时经本项目网关')
  .requiredOption('--project-revision <revision>', 'status/plan 返回的项目 revision')
  .option('--token-env <name>', 'Console token 所在环境变量', 'ZHIN_CONSOLE_TOKEN')
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .action(async (name: string, options: LiveOptions & { projectRevision: string }) => {
    console.log(JSON.stringify(await requireInstance({ type: PLUGIN_RPC.APPLY, instanceKey: name, expectedProjectRevision: options.projectRevision }, options), null, 2));
  });

packagesCommand
  .command('verification-plan <name>')
  .description('列出业务检查及副作用，不执行（默认经本项目网关读取运行中的实例）；没有连上实例时说明没有当前 generation 与可执行的检查')
  .option('--live <host-url>', '运行中的 Host URL；省略时经本项目网关')
  .option('--token-env <name>', 'Console token 所在环境变量', 'ZHIN_CONSOLE_TOKEN')
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .option('--json', '输出原始 JSON 结构（generation、projectRevision、checkRevision、checks）')
  .action(async (name: string, options: LiveOptions & { json?: boolean }) => {
    const answer = await askInstance<VerificationPlanView>({ type: PLUGIN_RPC.PLAN_VERIFICATION, instanceKey: name }, options);
    const offline = 'unavailable' in answer;
    const plan = offline ? await new PluginManagementWorkflow(process.cwd()).verificationPlan(name) : answer.data;
    if (options.json) {
      output.json(plan);
      return;
    }
    output.line(...formatVerificationPlan(plan, offline
      ? { unavailable: answer.unavailable }
      : { live: answer.live, viaGateway: answer.viaGateway === true }));
  });

packagesCommand
  .command('verify <name> <check-id>')
  .description('执行已查看副作用的精确业务检查；运行期变更会拒绝旧计划')
  .option('--live <host-url>', '运行中的 Host URL；省略时经本项目网关')
  .requiredOption('--generation <number>', '验证计划的 generation')
  .requiredOption('--project-revision <revision>', '验证计划的项目 revision')
  .requiredOption('--check-revision <revision>', '验证计划的检查摘要')
  .option('--token-env <name>', 'Console token 所在环境变量', 'ZHIN_CONSOLE_TOKEN')
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .action(async (name: string, checkId: string, options: LiveOptions & { generation: string; projectRevision: string; checkRevision: string }) => {
    const expectedGeneration = Number(options.generation);
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) throw new Error('generation must be a nonnegative integer');
    console.log(JSON.stringify(await requireInstance({ type: PLUGIN_RPC.VERIFY, instanceKey: name, checkId, expectedGeneration, expectedProjectRevision: options.projectRevision, expectedCheckRevision: options.checkRevision }, options), null, 2));
  });

packagesCommand
  .command('remove <name>')
  .description('移除已安装的 zhin-package 技能包（仅管理技能包，非 npm 插件依赖；卸载 npm 插件 / 适配器请用 zhin uninstall plugin|adapter）')
  .option('-l, --local', '从项目 .zhin/packages/ 移除技能包')
  .action((name: string, opts: { local?: boolean }) => {
    const ok = removeZhinPackage(name, { local: opts.local });
    if (ok) {
      console.log(`✅ 已移除技能包 ${name}`);
      return;
    }
    const scopeHint = opts.local ? '项目 .zhin/packages/' : '全局 ~/.zhin/packages/';
    logger.error(`未找到已安装的 zhin-package 技能包: ${name}（检查范围：${scopeHint}）`);
    logger.info(`提示：zhin packages remove 仅管理 zhin-package 技能包，不卸载 npm 插件依赖。如果你要卸载 npm 插件或适配器，请改用：\n  zhin uninstall plugin ${name}\n  zhin uninstall adapter ${name}`);
    process.exitCode = 1;
  });

packagesCommand
  .command('list')
  .description('分组列出项目依赖（适配器 / 插件 / Zhin 框架与功能包 / 其他依赖）与 zhin-package 技能包')
  .option('-l, --local', '技能包只列项目本地（.zhin/packages/）')
  .option('--json', '以 JSON 输出（{ packages, skillPacks }）')
  .action((opts: { local?: boolean; json?: boolean }) => {
    // From a subdirectory (plugins/foo) too: the project root, not the current directory.
    const projectRoot = findProjectRoot(process.cwd());
    const roots = opts.local
      ? [resolvePackagesRoot(true, projectRoot)]
      : [resolvePackagesRoot(false, projectRoot), resolvePackagesRoot(true, projectRoot)];
    const seen = new Set<string>();
    const skillPacks: SkillPackEntry[] = [];
    for (const root of roots) {
      for (const pkg of readLock(root).packages) {
        if (seen.has(pkg.name)) continue;
        seen.add(pkg.name);
        skillPacks.push({ name: pkg.name, source: pkg.source, local: pkg.local === true });
      }
    }
    // #1250: this used to print only the skill packs ("（无已安装 zhin-package）" next to 40 plugins).
    const packages = listProjectPackages(projectRoot);
    if (opts.json) {
      output.line(JSON.stringify({ packages, skillPacks }, null, 2));
      return;
    }
    output.line(...renderProjectPackages(packages, skillPacks));
  });

packagesCommand
  .command('update [source]')
  .description('更新已安装的 zhin-package 技能包（仅管理技能包，重新 install；更新 npm 插件或项目依赖请用 zhin update）')
  .option('-l, --local', '仅更新项目本地 .zhin/packages/ 中的技能包')
  .action((source: string | undefined, opts: { local?: boolean }) => {
    const root = resolvePackagesRoot(!!opts.local);
    const lock = readLock(root);
    const targets = source
      ? lock.packages.filter(p => p.name === source || p.source === source)
      : lock.packages;
    if (targets.length === 0) {
      const scopeHint = opts.local ? '项目 .zhin/packages/' : '全局 ~/.zhin/packages/';
      if (source) {
        logger.error(`未找到已安装的 zhin-package 技能包: ${source}（检查范围：${scopeHint}）`);
        logger.info(`提示：zhin packages update 仅管理 zhin-package 技能包，不更新 npm 插件依赖。如果你要更新 npm 插件或项目依赖，请改用：\n  zhin update ${source}`);
        process.exitCode = 1;
        return;
      }
      logger.info(`ℹ️ 没有已安装的 zhin-package 技能包（检查范围：${scopeHint}）；如要更新 npm 插件或项目依赖，请改用 zhin update`);
      return;
    }
    for (const pkg of targets) {
      removeZhinPackage(pkg.name, { local: pkg.local });
      installZhinPackage(pkg.source, { local: pkg.local });
      console.log(`✅ 已更新技能包 ${pkg.name}`);
    }
  });

export { packagesCommand };

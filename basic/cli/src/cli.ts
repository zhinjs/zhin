#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { setCliFlags } from './utils/cli-flags.js';
import { findUnknownCommand, formatUnknownCommand } from './utils/unknown-command.js';

interface LazyCommandEntry {
  readonly name: string;
  readonly description: string;
  readonly args?: string;
  readonly hasOptions?: boolean;
  readonly aliases?: readonly string[];
  readonly hidden?: boolean;
  readonly load: () => Promise<Command>;
}

const GLOBAL_BOOLEAN_FLAGS = new Set(['--verbose', '--debug']);

/** Resolve the top-level subcommand name from process.argv without loading all command modules. */
function resolveRequestedCommand(argv: readonly string[]): string | undefined {
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index]!;
    if (arg === '--') return undefined;
    if (GLOBAL_BOOLEAN_FLAGS.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith('-')) return undefined;
    if (arg === 'help') {
      for (let next = index + 1; next < argv.length; next += 1) {
        const candidate = argv[next]!;
        if (!candidate.startsWith('-')) return candidate;
      }
      return undefined;
    }
    return arg;
  }
  return undefined;
}

const COMMAND_REGISTRY: readonly LazyCommandEntry[] = [
  {
    name: 'start',
    hasOptions: true,
    description: '启动管理网关与 Zhin 实例（默认后台运行；--foreground 前台运行，Ctrl+C 同时停止两者）',
    load: async () => (await import('./commands/lifecycle.js')).startCommand,
  },
  {
    name: 'ai',
    description: '模型服务管理（本机）',
    load: async () => (await import('./commands/ai.js')).aiCommand,
  },
  {
    name: 'stop',
    hasOptions: true,
    description: '停止网关与实例（经本地控制套接字）',
    load: async () => (await import('./commands/lifecycle.js')).stopCommand,
  },
  {
    name: 'restart',
    hasOptions: true,
    description: '重启实例（网关保持运行）；--gateway 重启网关本身',
    load: async () => (await import('./commands/lifecycle.js')).restartCommand,
  },
  {
    name: 'status',
    hasOptions: true,
    description: '查看网关、实例、适配器账号、MCP 服务与待处理事项（网关未运行时退出码为 3）',
    load: async () => (await import('./commands/lifecycle.js')).statusCommand,
  },
  {
    name: 'logs',
    hasOptions: true,
    description: '查看实例日志（网关运行时经 gateway.instance.logs；否则读取 .zhin/logs/instance.log）；带过滤条件时搜索全部日志文件',
    load: async () => (await import('./commands/lifecycle.js')).logsCommand,
  },
  {
    name: 'update',
    hasOptions: true,
    args: '[packages...]',
    description: '更新依赖（网关运行时经网关：停实例 → 包管理器 → 启实例，失败回滚）',
    load: async () => (await import('./commands/lifecycle.js')).updateCommand,
  },
  {
    name: 'build',
    hasOptions: true,
    args: '[plugin]',
    description: '构建插件：按目录自动编译 src（tsc）与 client（esbuild）；也可在 zhin workspace 下批量构建 plugins/*',
    load: async () => (await import('./commands/build.js')).buildCommand,
  },
  {
    name: 'new',
    hasOptions: true,
    args: '[plugin-name]',
    description: '创建约定式插件包模板（Plugin Runtime）；独立插件包的官方入口：zhin new <name> --standalone',
    load: async () => (await import('./commands/new.js')).newCommand,
  },
  {
    name: 'create',
    hasOptions: true,
    args: '<kind> <name>',
    description: '在当前插件包生成约定目录能力文件，并在 package.json#zhin.features 声明对应 Feature',
    load: async () => (await import('./commands/create.js')).createCommand,
  },
  {
    name: 'pub',
    hasOptions: true,
    args: '[plugin-name]',
    description: '发布插件到 npm（在 zhin new --standalone 生成的插件目录内可直接运行：npx @zhin.js/cli pub）',
    load: async () => (await import('./commands/pub.js')).pubCommand,
  },
  {
    name: 'plugin',
    description: '插件作者工具',
    load: async () => (await import('./commands/plugin.js')).pluginCommand,
  },
  {
    name: 'install',
    hasOptions: true,
    args: '[plugin]',
    description: '安装插件（npm 包或 git 仓库）',
    load: async () => (await import('./commands/install.js')).installCommand,
  },
  {
    name: 'add',
    description: '旧写法，等同 zhin install（生成能力文件用 zhin create）',
    hidden: true,
    load: async () => (await import('./commands/install.js')).addAliasCommand,
  },
  {
    name: 'uninstall',
    description: '卸载插件或适配器（系统服务请用 zhin service uninstall）',
    load: async () => (await import('./commands/uninstall.js')).uninstallCommand,
  },
  {
    name: 'enable',
    args: '<plugin>',
    description: '启用已安装并声明的插件实例（从 disable_plugins 移除）',
    load: async () => (await import('./commands/enable.js')).enableCommand,
  },
  {
    name: 'disable',
    args: '<plugin>',
    description: '停用已安装并声明的插件实例（加入 disable_plugins）',
    load: async () => (await import('./commands/enable.js')).disableCommand,
  },
  {
    name: 'search',
    hasOptions: true,
    args: '[keyword]',
    description: '搜索 Zhin.js 插件（等价于 zhin packages search）',
    load: async () => (await import('./commands/search.js')).searchCommand,
  },
  {
    name: 'info',
    args: '<package>',
    description: '查看插件详细信息（等价于 zhin packages info）',
    load: async () => (await import('./commands/search.js')).infoCommand,
  },
  {
    name: 'service',
    description: '管理系统服务（开机自启 / 守护）',
    load: async () => (await import('./commands/install-service.js')).serviceCommand,
  },
  {
    name: 'doctor',
    hasOptions: true,
    aliases: ['health'],
    description: '检查系统环境和项目配置',
    load: async () => (await import('./commands/doctor.js')).doctorCommand,
  },
  {
    name: 'setup',
    hasOptions: true,
    description: '交互式配置向导 / Interactive configuration wizard',
    load: async () => (await import('./commands/setup.js')).setupCommand,
  },
  {
    name: 'config',
    hasOptions: true,
    description: '通过运行中的 Host 读取/修改配置；--offline 显式离线操作本地文件',
    load: async () => (await import('./commands/config.js')).configCommand,
  },
  {
    name: 'onboard',
    hasOptions: true,
    description: '引导与配置向导：在项目内复用现有配置/环境变量/data，保持或重新配置',
    load: async () => (await import('./commands/onboard.js')).onboardCommand,
  },
  {
    name: 'schedule',
    hasOptions: true,
    description: '持久化调度任务（操作运行中的实例）',
    load: async () => (await import('./commands/schedule.js')).scheduleCommand,
  },
  {
    name: 'chat-roles',
    description: '聊天角色的导出与导入（ADR 0060；授予与撤销请用 Console「聊天角色」页或聊天命令）',
    load: async () => (await import('./commands/chat-roles.js')).chatRolesCommand,
  },
  {
    name: 'migrate',
    hasOptions: true,
    description: '升级项目依赖、scripts 与目录结构；v1 配置（缺少 configVersion: 2）请用 zhin migrate instances',
    load: async () => (await import('./commands/migrate.js')).migrateCommand,
  },
  {
    name: 'send',
    hasOptions: true,
    args: '<scene_id> [content...]',
    description: '向 daemon 运行中的机器人指定场景发送消息（需启用 HTTP 服务）',
    load: async () => (await import('./commands/send.js')).sendCommand,
  },
  {
    name: 'watch',
    hasOptions: true,
    description: '监视运行中实例（Host API：stats / bots / assistant jobs）',
    load: async () => (await import('./commands/watch.js')).watchCommand,
  },
  {
    name: 'packages',
    description: '已安装的包与插件状态，以及 zhin-package 技能包（ADR 0010）；安装 / 卸载 / 搜索插件用 zhin install / uninstall / search / info',
    load: async () => (await import('./commands/packages.js')).packagesCommand,
  },
  {
    name: 'agent',
    description: '查看 Agent 能力 / Inspect Agent capabilities',
    load: async () => (await import('./commands/agent.js')).agentCommand,
  },
  {
    name: 'runtime',
    description: '管理约定式 Plugin Runtime 项目',
    load: async () => (await import('./commands/runtime.js')).runtimeCommand,
  },
  {
    name: 'trace',
    hasOptions: true,
    args: '[turn]',
    description: '查看 Agent 回合的 trace 或多 Agent 协作 Engagement 拓扑图',
    load: async () => (await import('./commands/trace.js')).traceCommand,
  },
  {
    name: 'usage',
    description: '模型用量账本',
    load: async () => (await import('./commands/usage.js')).usageCommand,
  },
  {
    name: 'dev',
    description: '开发辅助：外部项目联调本地 zhin 源码；把独立插件接进 bot 热重载开发',
    load: async () => (await import('./commands/dev.js')).devCommand,
  },
  {
    name: 'use-cases',
    args: '[id]',
    description: '按用途找到插件、配置步骤与适用范围（只读，不安装或发送）',
    load: async () => (await import('./commands/use-cases.js')).useCasesCommand,
  },
  {
    name: 'preview',
    hasOptions: true,
    args: '[dir]',
    description: '启动本地组件与页面蓝图实时预览工作台（自动扫描项目的 components/* 与 pages/*，支持热重载、在线改 Props 与盒模型调样式）',
    load: async () => (await import('./commands/preview.js')).previewCommand,
  },
  {
    name: 'console',
    description: 'Console 访问控制：初始化、用户管理与账号存储迁移（ADR 0049 / 0059）',
    load: async () => (await import('./commands/console.js')).consoleCommand,
  },
  {
    name: 'db',
    description: '项目数据库工具',
    load: async () => (await import('./commands/db.js')).dbCommand,
  },
];

// src/cli.ts 与 lib/cli.js 都在包根下一层，../package.json 就是 @zhin.js/cli 自己的清单。
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const program = new Command();

program
  .name('zhin')
  .description('Zhin机器人框架CLI工具')
  .version(version)
  .option('--verbose', '诊断日志带时间、级别和来源前缀（写到 stderr）')
  .option('--debug', '实例返回内部错误时显示日志关联 id，并从实例日志中找出对应行')
  .hook('preAction', (root) => {
    const { verbose, debug } = root.opts<{ verbose?: boolean; debug?: boolean }>();
    setCliFlags({ verbose: !!verbose, debug: !!debug });
  });

const cliArgs = process.argv.slice(2);
const requestedCommand = resolveRequestedCommand(cliArgs);

// 注册命令：仅动态加载当前请求的命令模块；其余命令（含根 --help）全部以轻量 stub 渲染，零模块加载开销。
for (const entry of COMMAND_REGISTRY) {
  const isRequested = requestedCommand !== undefined
    && (entry.name === requestedCommand || entry.aliases?.includes(requestedCommand) === true);
  let cmd: Command;
  if (isRequested) {
    cmd = await entry.load();
  } else {
    cmd = new Command(entry.name).description(entry.description);
    if (entry.hasOptions) cmd.option('--help');
    if (entry.args) cmd.arguments(entry.args);
    if (entry.aliases?.length) cmd.aliases([...entry.aliases]);
  }
  program.addCommand(cmd, entry.hidden ? { hidden: true } : undefined);
}

// #1250: an unknown subcommand is an error (exit 1) even with --help, where commander would
// print the parent's help and exit 0; the message names the closest command.
const unknownCommand = findUnknownCommand(program, process.argv.slice(2));
if (unknownCommand) {
  process.stderr.write(`${formatUnknownCommand(unknownCommand).join('\n')}\n`);
  process.exit(1);
}

try {
  await program.parseAsync();
} catch (error) {
  console.error(`zhin: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

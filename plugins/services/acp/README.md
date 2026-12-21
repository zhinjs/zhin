# @zhin.js/acp

Zhin.js 官方可选服务插件：通过 [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) 接入本机主流 IDE/CLI 编程协作者（**Claude Code、OpenAI Codex、Cursor Agent、Google Antigravity、DeepSeek Harness、Grok Bot/CLI、OpenCode、Gemini CLI**）。

在 Zhin 中，**主聊天 AI 担任「协调者」**，面向用户统一理解意图、派发任务、把关审批与汇总结果；**ACP 编程代理与既有子 Agent、A2A 远端 Agent 同属「协作者」**，专责本地代码仓读写、测试与工程执行。

本包内置零外部依赖的 stdio NDJSON-RPC 2.0 客户端，自带主流预设、本机 CLI 检测与安装引导、以及 Console 可视化管理页，不污染 `zhin.js` / `@zhin.js/agent` / `@zhin.js/a2a` 核心包。设计细节见 [ADR 0070](../../../docs/adr/0070-acp-coding-agent-service.md)。

## 安装与配置

```bash
pnpm add @zhin.js/acp
```

在 `zhin.config.yml` 中挂载插件并声明允许的工作目录白名单与协作者（支持用 `preset` 一键套用预设）：

```yaml
plugins:
  acp: "@zhin.js/acp"

acp:
  enabled: true
  defaultAgent: claude          # 仅配置 1 个协作者时自动默认
  allowedRoots:
    - /Users/me/projects        # 必填绝对路径，不可包含系统根目录
  maxSessions: 4
  idleTimeoutMs: 1800000        # 30 分钟空闲自动回收子进程
  promptTimeoutMs: 600000       # 单回合最长 10 分钟
  permissionTimeoutMs: 120000   # 权限确认超时自动拒绝
  progressThrottleMs: 3000      # 进度推送节流间隔
  agents:
    claude:
      preset: claude            # 自动填充 claude-code-acp 与展示名
      defaultCwd: /Users/me/projects/zhin
    codex:
      preset: codex
    cursor:
      preset: cursor            # 如本机命令为 agent，可加 command: agent 覆盖
    antigravity:
      preset: antigravity
    deepseek:
      preset: deepseek
      env:
        DEEPSEEK_API_KEY: ${DEEPSEEK_API_KEY}
    grok:
      preset: grok
      env:
        XAI_API_KEY: ${XAI_API_KEY}
```

## 内置主流预设与 CLI 安装引导

运行 `acp presets` 或打开 Console「**ACP 编程协作者**」页面，会自动检测本机 `PATH` 中已就绪的 CLI 并给出缺失项的安装命令：

| 预设 ID | IDE / CLI | 默认命令 | 安装引导 |
| --- | --- | --- | --- |
| `claude` | Claude Code | `claude-code-acp` | `npm i -g @anthropic-ai/claude-code @zed-industries/claude-code-acp` |
| `codex` | OpenAI Codex | `codex-acp` | `npm i -g @openai/codex @zed-industries/codex-acp` |
| `cursor` | Cursor Agent | `cursor-agent acp` | `curl https://cursor.com/install -fsS \| bash` |
| `antigravity` | Google Antigravity | `agy acp` | 在 Antigravity 应用中启用 `agy` CLI |
| `deepseek` | DeepSeek Harness | `deepseek-harness acp` | 安装 DeepSeek Harness CLI 并配置 `DEEPSEEK_API_KEY` |
| `grok` | Grok Bot / CLI | `grok-acp` | 安装 Grok CLI / ACP 桥接并配置 `XAI_API_KEY` |
| `opencode` | OpenCode | `opencode acp` | `curl -fsSL https://opencode.ai/install \| bash` |
| `gemini` | Gemini CLI | `gemini --experimental-acp` | `npm i -g @google/gemini-cli` |

## 极简命令（直达操控）

所有命令均限定 `owner@global` 可用；每个 IM 会话自动记住最近绑定的协作者与工作目录：

| 命令 | 作用 | 示例 |
| --- | --- | --- |
| `acp <任务...>` | 向当前/默认协作者发任务（支持 `-a <代理>` `-d <目录>` `-n`） | `acp 跑一下单测看看哪挂了` |
| `acp` / `acp ls` | 查看已配置协作者与活跃会话（带短编号 `#1`、`#2`） | `acp` |
| `acp presets` | 检测本机主流 CLI 就绪状态并输出安装引导 | `acp presets` |
| `acp use <代理\|#编号> [目录]` | 切换当前会话默认绑定（目录支持白名单下短名） | `acp use codex zhin` |
| `acp stop [编号]` | 中断正在执行的回合（`session/cancel`），保留会话 | `acp stop` |
| `acp kill [编号\|all]` | 彻底关闭会话并终止子进程 | `acp kill all` |

## 协调者工具（主聊天 AI 自动调用）

挂载为 `acp` 实例后，主聊天 AI 与 `owner@global` 对话时可直接调用以下 4 个工具（无需手动敲命令）：

- `acp__list`（只读、免审批）：查看已配置协作者（含本机 CLI 状态）、白名单目录、活跃会话与主流预设引导。
- `acp__send`（`risk: 'dangerous'`、`requiresApproval: 'human'`、禁止无人值守回合）：发起或自动续聊 ACP 会话，返回脱敏后的结构化回复与工具摘要。
- `acp__cancel`（`requiresApproval: 'human'`、禁止无人值守回合）：中断正在运行的回合。
- `acp__close`（`requiresApproval: 'human'`、禁止无人值守回合）：关闭会话并终止子进程。

## Console 管理页

插件自带声明式 Console 页面（`pages/index`）：
- 实时统计：已配置协作者数、活跃会话数、本机已就绪 CLI 数、最大并发上限；
- 活跃会话表：支持单行中断回合 / 关闭进程，以及顶部一键回收空闲 / 全部关闭；
- 已配置协作者与主流预设表：实时检测本机 CLI 是否已安装，直接展示安装命令与鉴权说明。

## 安全保障

1. **严格权限门禁**：全部工具与命令硬编码 `owner@global`，非全局主人不可见也不可调用；写/控制类工具启用 ADR 0036 硬闸（`requiresApproval: 'human'`）并禁止无人值守回合执行。
2. **目录逃逸防护**：`allowedRoots` 必填绝对路径且禁止根目录；所有目标 `cwd` 均经 `fs.realpath` 校验，拦截 `..` 与符号链接逃逸。
3. **最小环境变量与出站脱敏**：子进程仅继承安全基础变量与 `agents.<id>.env` 中显式声明的变量；权限确认参数、`stderr`、进度与回复正文均经 `redactSecretText` 脱敏。
4. **权限确认 fail-closed**：ACP 发起 `session/request_permission` 时经 `ToolQuestionPort` / `CommandContext.choose` 桥接到原 IM 会话确认，无交互通道、超时、回合已结束或异常一律自动拒绝。
5. **进程组回收无孤儿**：会话池托管于代级 `PluginStore`，POSIX 启用进程组（`detached` + `-pid`），超时/中止/HMR/停机时按 `session/cancel` → `SIGTERM` → `SIGKILL` 彻底回收整棵子进程树。

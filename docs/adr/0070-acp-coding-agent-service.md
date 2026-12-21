---
sidebar: false
---

# ADR 0070：ACP 编程代理接入服务插件（`@zhin.js/acp`）

状态：已实现 P1–P2，待首发（2026-12-21）

关联：[ADR 0001](./index.md)（Plugin Runtime 与约定目录）、[ADR 0019](./index.md)（IM 核心 ≤10MB 安装分层）、[ADR 0034](./0034-activity-feedback-service-plugin.md)（服务插件生命周期与代级隔离先例）、[ADR 0048](./0048-agent-harness.md)（Agent Harness 与 A2A 边界）、[ADR 0056](./0056-chat-roles.md)（聊天角色与 `owner@global` 授权）、[ADR 0067](./0067-high-risk-confirm-tiers.md)（读取外部内容后的高危动作确认分级）。

## 1. 背景与定位边界

Zhin.js 的定位是**多通道 IM 个人/团队助手框架**，而非 Cursor / Claude Code 类的 coding agent。但在日常工程场景中，维护者经常需要通过 IM（手机端 QQ、Telegram、飞书、Slack、Discord 等）远程向本机编程代理（Claude Code、Codex、OpenCode、Gemini CLI 等支持 [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) 的代理）派发代码排查、修复、测试与提交任务，并在 IM 中直接完成权限审批与结果查看。

两种定位天然互补，形成**「协调者—协作者」**分工：

- **主聊天 AI（协调者）**：依托 Zhin 的多平台 IM 接入、身份与角色鉴权、高危确认与交互卡片、会话记忆与日程，面向用户统一理解意图、拆解派活、把关审批并汇总结果。
- **ACP 编程代理（与既有子 Agent、A2A 远端 Agent 同属「协作者」）**：各司其职执行专业任务；其中 ACP 协作者专责本地代码仓读写、终端执行、LSP / diff 等工程能力。

与此同时，必须守住两条架构边界：

1. **不进入核心包**：不得在 `zhin.js`、`@zhin.js/agent`、`@zhin.js/ai` 中引入本地编程代理管理或子进程逻辑，守住 [ADR 0019](./index.md) 的 IM 核心体积与纯生活助手部署边界。
2. **不硬塞进 `@zhin.js/a2a`**：A2A v1.0 是跨网络的 HTTP + Agent Card + Task 协议；ACP 是面向本机子进程的 `stdio` 长会话流协议，重度依赖实时交互式权限请求（`session/request_permission`）、工作目录切换与即时取消。将两者耦合会污染 `@zhin.js/a2a` 的纯净实现。

## 2. 决策

以**独立可选官方服务插件**形态提供 ACP 接入能力：包名 `@zhin.js/acp`，目录 `plugins/services/acp`。

### 2.1 零外部依赖的轻量 stdio NDJSON-RPC 2.0 客户端

与 Zhin 原生零依赖 LLM 协议栈的工程原则保持一致，`@zhin.js/acp` **不引入外部 ACP SDK**，直接基于 Node.js 内置 `node:child_process` 与 `node:readline` 实现轻量 NDJSON-RPC 2.0 传输层与 ACP 客户端状态机：

- **传输层（`src/transport.ts`）**：按行收发 UTF-8 JSON-RPC 2.0 帧（`\n` 分隔），严格校验 `jsonrpc: "2.0"`、请求 `id` 关联、并发调用超时、背压与 `stderr` 环形缓冲日志（仅保留脱敏摘要用于诊断，不无限堆积内存）。
- **协议层（`src/client.ts`）**：实现 ACP 核心握手与会话原语：
  - `initialize`：协商 `protocolVersion` 与 `clientCapabilities`；
  - `session/new` / `session/load`（按对端能力按需支持）/ `session/prompt` / `session/cancel`；
  - 接收代理推送的 `session/update` 通知（`agent_message_chunk`、`tool_call`、`tool_call_update`、`plan` 等）；
  - 处理代理反向发起的 `session/request_permission` 请求。
- **客户端能力声明（首期最小面）**：首期 `clientCapabilities` 默认声明不代管 `fs` 与 `terminal` 回调（由编程代理自身受控工具执行），避免在插件内重复实现文件系统与 PTY 沙箱；后续若需要由 Zhin 接管只读/受限文件回调，再复用同一套 `allowedRoots` 路径守卫增量开放。

### 2.2 包结构与对外能力面

遵循 Zhin Plugin Runtime 约定目录（[插件编写规范](../authoring/agent-tools.md)），不污染任何核心包：

```text
plugins/services/acp/
├── package.json                  # @zhin.js/acp，零外部 runtime 依赖
├── plugin.ts                     # definePlugin()：托管代级 AcpSessionPool 与生命周期清理
├── schema.json                   # 插件配置声明（agents、allowedRoots、超时与上限）
├── src/
│   ├── presets.ts                # 主流 IDE/CLI 预设（Claude/Codex/Cursor/Antigravity/DeepSeek/Grok/OpenCode/Gemini）与纯 PATH 检测
│   ├── config.ts                 # 配置解析、preset 展开、默认值与最小环境变量白名单
│   ├── path-guard.ts             # allowedRoots（绝对路径必填）+ fs.realpath 路径逃逸校验
│   ├── transport.ts              # 零依赖 stdio NDJSON-RPC 2.0 传输层、EPIPE 防护与 POSIX 进程组回收
│   ├── client.ts                 # ACP 协议状态机（initialize / session/* / callbacks）
│   ├── session-pool.ts           # 代级会话池、并发去重、串行 prompt 队列、空闲回收与去同步强杀
│   ├── permission-bridge.ts      # session/request_permission → ToolQuestionPort / CommandContext.choose（含脱敏）
│   ├── progress-reporter.ts      # session/update 节流脱敏摘要与 IM 进度回推
│   ├── runtime.ts                # PluginStore Token 与状态/预设格式化
│   └── console.ts                # Console 管理页 RPC（状态快照、中断/关闭/回收操作）
├── pages/
│   └── index/index.ts            # Console 声明式管理页（会话表、CLI 检测、主流预设安装引导）
├── tools/
│   ├── list/index.ts             # acp__list：查看已配置协作者、CLI 状态、活跃会话与预设（readOnly）
│   ├── send/index.ts             # acp__send：发起或续聊 ACP 会话（dangerous + human 审批 + 禁无人值守）
│   ├── cancel/index.ts           # acp__cancel：中断正在执行的回合（human 审批 + 禁无人值守）
│   └── close/index.ts            # acp__close：关闭会话并终止子进程（human 审批 + 禁无人值守）
├── commands/
│   └── acp/
│       ├── [[...prompt]]/index.ts  # acp（看状态） / acp <任务...>（原生 -a/-d/-n 选项）
│       ├── ls/index.ts             # acp ls：列出代理与活跃会话（带短编号 #1/#2）
│       ├── presets/index.ts        # acp presets：检测本机主流 CLI 并输出安装引导
│       ├── use/[target]/index.ts   # acp use <agent|#id> [cwd]：切换当前会话默认绑定
│       ├── stop/[[id]]/index.ts    # acp stop [id]：中断当前回合（不填默认当前会话）
│       └── kill/[[id]]/index.ts    # acp kill [id|all]：彻底关闭会话与子进程
└── tests/                        # 含 Mock ACP stdio Server 的端到端单测与安全回归测试
```

#### 命令设计：极简高频优先

每个 IM 会话自动记住最近一次绑定的 ACP 会话（`agent` + `cwd` + `sessionId`）；配置项支持 `defaultAgent`（仅配置 1 个代理时自动默认）、`preset`（一键套用主流 IDE/CLI 预设）与 `defaultCwd`（`allowedRoots` 仅 1 项时自动默认），日常操作尽量压到最短：

| 命令 | 作用 | 说明 |
| --- | --- | --- |
| `acp <任务...>` | 直接向当前/默认代理发任务 | 90% 高频入口，如 `acp 跑一下单测看哪挂了`；原生支持 `-a <agent>`、`-d <项目名或路径>`、`-n`（新会话） |
| `acp` / `acp ls` | 查看代理与活跃会话 | 无参直接看状态，会话附带短编号（`#1`、`#2`）便于引用 |
| `acp presets` | 检测本机 CLI 与安装引导 | 列出 Claude Code / Codex / Cursor / Antigravity / DeepSeek Harness / Grok / OpenCode / Gemini CLI 就绪状态与安装命令 |
| `acp use <agent\|#id> [cwd]` | 切换当前 IM 会话绑定 | 如 `acp use codex zhin` 或 `acp use #2`；`cwd` 支持 `allowedRoots` 下的子目录名简写 |
| `acp stop [id]` | 中断正在执行的回合 | 发送 `session/cancel`，保留会话上下文；省略 `id` 默认当前会话 |
| `acp kill [id\|all]` | 彻底关闭会话与子进程 | 释放进程与并发名额；省略 `id` 默认当前会话 |

#### 主聊天 AI 工具面：自然语言直接操控 ACP

让主聊天 AI 能够无缝充当「协调者」，将本机 ACP 编程代理作为与既有子 Agent、A2A 远端 Agent 并列的「协作者」统一调度；用户用自然语言即可指挥协作者（如「让 claude 查下 zhin 的构建报错」「太慢了停掉吧」「切到 codex 重试」），4 个工具职责单一且读写分离（挂载为 `acp` 时对外名为 `acp__list` / `acp__send` / `acp__cancel` / `acp__close`，附带检索 `keywords`）：

| 工具 | 读写属性 | 审批策略 | 职责与返回值 |
| --- | --- | --- | --- |
| `acp__list` | `readOnly: true` | `never` | 返回已配置代理清单（含 CLI 就绪状态与默认值）、`allowedRoots`、活跃会话与主流预设引导，让主 AI 调用前先对齐真实配置 |
| `acp__send` | 写操作（`dangerous`） | `human` + 禁无人值守 | 发起新任务或续聊现有会话；`agent` / `cwd` / `sessionId` 均支持智能默认与自动复用；返回脱敏后的 `sessionId`、`stopReason`、回复与工具摘要 |
| `acp__cancel` | 控制操作 | `human` + 禁无人值守 | 中断指定或当前会话正在运行的回合（保留会话上下文） |
| `acp__close` | 控制操作 | `human` + 禁无人值守 | 关闭指定会话（或 `all`）并终止对应子进程 |

### 2.3 配置模型（`schema.json`）

```yaml
plugins:
  acp: "@zhin.js/acp"

acp:
  enabled: true
  defaultAgent: claude            # 可选；仅配置 1 个代理时自动默认
  allowedRoots:
    - /Users/me/projects
  maxSessions: 4
  idleTimeoutMs: 1800000          # 30 分钟无活动自动回收子进程
  promptTimeoutMs: 600000         # 单次 prompt 最长 10 分钟
  permissionTimeoutMs: 120000     # 权限确认 2 分钟未回复自动拒绝
  progressThrottleMs: 3000        # 进度消息节流间隔
  agents:
    claude:
      displayName: Claude Code
      command: claude-code-acp
      args: []
      defaultCwd: /Users/me/projects/zhin
      env:
        ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY}
```

关键约束：

- **`allowedRoots` 必须显式配置且非空**：未配置或包含根目录（`/`、`C:\`）时默认拒绝启动任何会话，防止误配导致全盘暴露。
- **环境变量最小化（allowlist）**：启动 ACP 子进程时**不整包透传**宿主 `process.env`，仅继承基础运行环境（`PATH`、`HOME`、`USER`、`LANG`、`LC_ALL`、`TERM`、`TMPDIR` 等）及该代理 `agents.<id>.env` 中显式声明的变量，避免将 Zhin 自身的机器人 Token、数据库凭据意外泄露给外部子进程。

### 2.4 安全、权限与交互确认桥接

1. **严格限定 `owner@global`**（对齐 [ADR 0056](./0056-chat-roles.md)）：
   - 所有 `tools/acp-*` 与 `commands/acp/*` 均声明 `permissions: ['owner@global']`。
   - 普通群成员与群管理员在工具披露阶段完全看不到 ACP 工具；执行时由 `PermissionHost` 二次复核。
2. **与高危确认分级联动**（对齐 [ADR 0067](./0067-high-risk-confirm-tiers.md)）：
   - `acp_list` 声明 `readOnly: true` + `requiresApproval: 'never'`，主聊天 AI 随时可零打扰查询可用代理与会话状态。
   - `acp_send` / `acp_cancel` / `acp_close` 声明 `requiresApproval: 'on-risk'`（非 `readOnly`）：当当前回合读过群聊他人消息、网页等外部不可信内容后再调用时，由 Zhin 审批层强制发起人确认；定时任务等无人值守回合默认拒绝。
3. **路径逃逸防护（`src/path-guard.ts`）**：
   - 每次创建会话前，对目标 `cwd` 与所有 `allowedRoots` 执行 `fs.realpath` 规范化并做目录边界前缀判断，拦截 `..` 穿越与符号链接逃逸。
4. **ACP `session/request_permission` → IM 实时确认（`src/permission-bridge.ts`）**：
   - 当运行中的 ACP 代理请求执行某项工具/改动权限时，通过 Zhin 原生 `ToolQuestionPort`（`acp__send`）或 `CommandContext.choose`（`acp <任务>`）向原 IM 会话发起实时交互确认（对 `rawInput` 与 `title` 做敏感字段脱敏），由 Zhin 核心按平台能力自动投影为原生按钮或文字确认并绑定发起人身份。
   - **默认拒绝（fail-closed）**：超时、无可用出站渠道、会话/回合已结束或插件停机时，一律返回 `cancelled`，绝不自动放行。

### 2.5 代级生命周期与进程回收

遵循 Zhin 的代级状态隔离原则（禁止模块级单例）：

- `plugin.ts` 使用 `definePluginStore<AcpSessionPool>()` 托管会话池，通过 `context.resources` 提供给 `tools/` 与 `commands/`。
- 同一 `sessionId` 内的 `session/prompt` 严格串行排队；`session/cancel` 可在运行中随时插队发送。
- 收到 `context.lifecycle` 清理或 `hmr.resume` 代际替换事件时，对全部活跃子进程依次执行：`session/cancel` → 关闭 stdin → `SIGTERM` → 宽限期（如 3 秒）后 `SIGKILL` 兜底，确保热重载与退出零孤儿进程。

## 3. 备选方案

| 备选方案 | 不采纳原因 |
| --- | --- |
| **直接依赖 `@agentclientprotocol/sdk`** | 引入外部 SDK 依赖树及上游版本跟随成本；ACP 的 stdio NDJSON-RPC 2.0 协议本身足够简洁，零依赖自研约 300–500 行即可覆盖全部所需原语，更符合 Zhin 轻量可控的工程约束。 |
| **做成独立 `acp-to-a2a` 桥接并复用 `@zhin.js/a2a`** | A2A 的无状态/任务态模型与 ACP 的实时 `request_permission`、工作区与流式取消存在语义鸿沟，经 `input-required` 转译会损失交互体验；桥接进程也额外增加部署运维负担。 |
| **直接内置进 `@zhin.js/agent`** | 违背 Zhin「生活/工作助手而非 coding agent」的定位与核心包体积分层，强迫不需要本地编程代理的用户承担子进程安全面。 |

## 4. 分阶段实施计划

| 阶段 | 目标与交付物 | 验证方式 |
| --- | --- | --- |
| **P1：协议与内核层** | 实现 `src/transport.ts`、`src/client.ts`、`src/path-guard.ts`、`src/session-pool.ts`（零外部依赖） | 编写 Mock ACP stdio Server，覆盖握手、流式更新、并发取消、超时强杀、符号链接路径逃逸、环境变量隔离全套单测 |
| **P2：插件接入与 IM 桥接** | 实现 `plugin.ts`、`schema.json`、`src/permission-bridge.ts`、`src/progress-reporter.ts`、`tools/acp-{list,send,cancel,close}`、`prompt-sections/acp`、`commands/acp/*` | 集成测试验证 `owner@global` 门禁、主 AI 调度闭环、按钮/降级确认、fail-closed 超时拒绝、HMR 替换无孤儿进程、`pnpm check:pack-imports` |
| **P3：发布与文档** | 同步 `pnpm sync:publishing-manifest`，补齐中英文插件 README，按 [publishing.md](../contributing/publishing.md#新包首次发布) 完成 `@zhin.js/acp` 首次发布与 OIDC 绑定 | CI 全量通过 + 本机接真实 ACP 代理端到端实测 |

## 5. 影响与风险

- **核心零影响**：未安装 `@zhin.js/acp` 的项目零体积、零运行开销；已安装项目默认需显式配置 `allowedRoots` 与 `agents` 后才可运行。
- **提示注入风险**：群聊中的恶意文本可能诱导模型调用 `acp_send`。通过「仅 `owner@global` 可见 + ADR 0067 外部内容高危确认 + ACP 二次 `request_permission`」三道防线叠加阻断。
- **协议演进兼容**：由于零依赖自研 ACP 客户端，需在 `client.ts` 中对未知 `session/update` 事件类型和扩展字段做宽容忽略（forward-compatible），并在后续根据 ACP 规范更新补齐测试夹具。

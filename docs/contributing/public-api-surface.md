# Public API 面（Public API Surface）

本清单是「一个 API 是 public 还是 internal」的判定 SSOT。目标是：维护者 10 分钟内能对任意符号做出判断，不需要读实现。

分三档：

| 档位 | 标签 | 含义 |
|------|------|------|
| Stable Public | `stable` / `experimental` | 用户侧创作面，承诺 semver（`experimental` 可在 minor 中调整，调整前在 changelog 明示） |
| Internal | `internal` | 框架内部机制。可读、可调试，但**不承诺不 break**，任何版本都可能变 |
| Deprecated | `deprecated` | 已迁移/不再推荐。保留兼容一个 minor 周期后删除 |

> 标注位置：源码 JSDoc（`@public` / `@internal`）优先标注入口文件；本清单为完整列表，二者冲突时以本清单为准并提 PR 修正。

## Stable Public（承诺 semver）

### define\* 创作函数

> 应用侧请从 **`zhin.js/*` 门面子路径**导入（依赖 `zhin.js` 即可）。下表「实现包」是 Feature provider / platformFeatures 挂载名，**不要**再单独 `pnpm add` 这些实现包。

| API | 稳定性 | 作者 import | 实现包 | 一句话 |
|-----|--------|-------------|--------|--------|
| `definePlugin` / `definePluginCapabilityGraph` | `stable` | `zhin.js` | `@zhin.js/kernel` | 约定式插件入口与显式能力图声明，`plugin.ts` 默认导出 |
| `definePage` / `definePageBlueprint` / `defineAdapterPage` / `defineCommentReviewPage` | `experimental` | `@zhin.js/console/plugin` | `@zhin.js/console` | Console 页面元数据与纯 `.ts` Server-Driven Blueprints（支持 Web / IM Card / CLI TUI 多端投影） |
| `command` | `stable` | `zhin.js/command` | `@zhin.js/command` | 命令模块（`commands/*/index.ts` 默认导出） |
| `defineAdapter` | `stable` | `zhin.js/adapter` | `@zhin.js/adapter` | 适配器模块（`adapters/*/index.ts` 默认导出），`create(context)` 默认返回 `{ client, connect, activate?, send }`，复杂协议可返回 Endpoint 子类 |
| `component` | `stable` | `zhin.js/component` | `@zhin.js/component` | Satori/SSR 组件（`components/*/index.ts(x)` 默认导出） |
| `middleware` | `stable` | `zhin.js/middleware` | `@zhin.js/middleware` | 中间件模块（`middlewares/*/index.ts` 默认导出） |
| `handler` | `stable` | `zhin.js/handler` | `@zhin.js/handler` | Lifecycle 事件处理器（`handlers/<name>/index.ts` 默认导出；带点事件显式声明 `event`） |
| `defineAgentTool` | `experimental` | `@zhin.js/tool`（`tools/<name>/index.ts`） | `@zhin.js/tool` | AI 工具模块，Agent 自动发现 |
| `defineAgentPromptSection` | `experimental` | `zhin.js/agent`（`@zhin.js/agent/feature/prompt-section`） | `@zhin.js/agent`（具名 provider `prompt-section`） | generation-owned Prompt 分段，声明 layer、预算保留级别与适用 profile |
| `defineMcp` | `experimental` | `@zhin.js/agent/feature/mcp` | `@zhin.js/agent`（具名 provider `mcp`） | generation-owned MCP 连接（`mcps/<name>/index.ts`） |
| `schedule` | `experimental` | `@zhin.js/core/feature/schedule` | `@zhin.js/core`（具名 provider `schedule`） | generation-owned 定时任务（`schedules/<name>/index.ts` 或 `plugin.ts` 注入） |

> 注意：**没有 `defineAgentSkill`**。Agent 技能是纯 Markdown（`skills/<name>/SKILL.md`，由 `@zhin.js/skill` 的 `parseSkillMarkdown` 解析），不是代码符号。

### 约定目录与文件

| 约定 | 稳定性 | 消费方 | 一句话 |
|------|--------|--------|--------|
| `plugin.ts` | `stable` | `zhin.js` | 插件根入口，默认导出 `definePlugin(...)` |
| `commands/` | `stable` | `@zhin.js/command`（作者 import：`zhin.js/command`） | `commands/**/index.ts`；支持 `[name]` / `[[name]]` / `[...name]` 动态参数目录 |
| `adapters/` | `stable` | `@zhin.js/adapter`（作者 import：`zhin.js/adapter`） | `adapters/<name>/index.ts` |
| `middlewares/` | `stable` | `@zhin.js/middleware`（作者 import：`zhin.js/middleware`） | `middlewares/<name>/index.ts` |
| `handlers/` | `stable` | `@zhin.js/handler`（作者 import：`zhin.js/handler`） | `handlers/<name>/index.ts`；同目录其他文件是 helper |
| `tools/` | `experimental` | `@zhin.js/tool` | `tools/<name>/index.ts` 是公共 Tool；Agent/Skill 私有 Tool 放在所属目录的同构 `tools/` 下 |
| `hooks/` | `experimental` | `@zhin.js/agent/hooks` | `hooks/<name>/index.ts`；Agent/Skill 私有 Hook 放在所属目录的同构 `hooks/` 下。只有创作类型，运行时目前不加载 `hooks/` |
| `skills/<name>/SKILL.md` | `experimental` | `@zhin.js/skill` / Agent 发现 | Skill Markdown，可在同目录附带参考资料与脚本（随 npm 包发布） |
| `mcps/` | `experimental` | `@zhin.js/agent`（具名 provider `mcp`） | `mcps/<name>/index.ts`，替代旧 connection 入口 |
| `schedules/` | `experimental` | `@zhin.js/core`（具名 provider `schedule`） | `schedules/<name>/index.ts`；也允许 `plugin.ts` 注入 |
| `pages/` | `experimental` | `@zhin.js/console-page` | `pages/<name>/index.ts(x)`；`nav` / `footer` 是布局槽 |

### Host Token（`context.resources.use(token)` 消费）

| Token | 稳定性 | 来源包 | 一句话 |
|-------|--------|--------|--------|
| `databaseHostToken` | `stable` | `zhin.js` | 数据库 Host 能力 |
| `scheduleHostToken` | `stable` | `zhin.js` | 定时任务 Host 能力 |
| `outboundHostToken` | `stable` | `zhin.js` | 跨平台出站消息能力 |
| `outboundMessageToken` | `stable` | `@zhin.js/core`（`zhin.js/core/runtime`） | 入站消息投递网关（适配器用） |
| `httpHostToken` | `stable` | `@zhin.js/http` | HTTP/WS Host 能力（Console、Webhook 用） |

### 语言与命令指引

`zhin.js/i18n` 的 `createTranslator`、`createFormatter`、`createMessages`（已弃用）、`Locale`、`MessageCatalog`、`MessageValues`、`DEFAULT_LOCALE`、`SUPPORTED_LOCALES`、`isLocale`、`resolveLocale`、`formatList`、`FormatListOptions` 和 `projectLocaleToken` 为 stable 创作面。`Message.locale`、`CommandContext.locale` 与两者的 `formatCommand()` 来自当前操作环境；未知调用环境返回 `undefined`。个人偏好存储端口属于内部 Host 装配，不由插件各自实现。具体配置和用法见[语言与本地化](../configuration/localization.md)。

### Agent 能力资源

| API | 稳定性 | 来源包 | 一句话 |
|-----|--------|--------|--------|
| `ctx.agent` / `AgentResourceHub` | `experimental` | `@zhin.js/agent` | generation-scoped Skill/SubAgent/Hook 支持资源；Tool 与 MCP 分别由对应 Feature 投影 |

### 适配器 Endpoint 端口

| API | 稳定性 | 作者 import | 一句话 |
|-----|--------|-------------|--------|
| `EndpointInboundMediaPort`（`roots()` / `origins()`）/ `EndpointHooks.inboundMedia` / `EndpointRuntime.inboundMedia` | `experimental` | `zhin.js/adapter` | 端点声明自己下载入站媒体的目录；Agent 只读这些目录内（解析符号链接后）且通过文件策略敏感检查的入站本机路径（#1250）。只声明 Endpoint 自己写入的目录。`origins()`（#1250 第 48 批）声明 Endpoint 配置的协议端地址，入站媒体和平台语音地址只在完全同源时保留非默认端口 |
| `EndpointInteractiveLimits` / `EndpointInteractiveLimitsResolver` / `EndpointHooks.interactiveLimits` / `EndpointRuntime.interactiveLimits` | `experimental` | `zhin.js/adapter` | 端点按会话收窄静态画像的原生按钮能力（`native: false`、`maxButtons`、`disabledButtons: false`, `commandButtons: false`），例如钉钉未配置卡片模板；Core 把多出的按钮降级为编号文本。只能收窄，不能放宽 |
| `fetchOutboundMedia()` / `createOutboundMediaFetcher()` / `OutboundMediaFetchError`（`refused`）/ `isOutboundMediaRefused()` / `outboundMediaNotice()` | `experimental` | `@zhin.js/core` | 适配器在本机下载出站媒体 URL 的唯一入口：只连公网 HTTPS、按校验过的地址连接、逐跳校验重定向、限大小与超时（含 DNS 与排队），本机最多 8 个并发（`maxConcurrent`），`probe` 用于尺寸探测；被拒时把该媒体换成 `outboundMediaNotice()` 的说明文字，消息照常发出（#1250 第 46 批）。平台服务端自己下载的 URL 不经过它 |

### Removed Legacy Hooks

| API | 稳定性 | 来源包 | 一句话 |
|-----|--------|--------|--------|
| `usePlugin()` / `getPlugin()` | `removed` | 无（不再导出） | 唯一入口为 `definePlugin` + `zhin start` |
| `MessageCommand` / `CommandFeature` | `removed` | 无（不再导出） | 命令统一使用 `command` + Runtime `CommandIndex` |
| `bootstrapNode` / `zhin.js/node` | `removed` | 无（子路径已删除） | 唯一启动入口为 `zhin start` |
| `AgentMessageSenderExtra` / `SenderScope` | `removed` | 无（不再导出） | 参与者身份只存于 `UserMessage.actor` |
| `buildSenderPrefix` / `applySenderExtraToUserMessage` / `stripSenderPrefixFromText` | `removed` | 无（不再导出） | 参与者标签由 AI 边界从 actor 渲染，不再从文本或 extra 推断身份 |
| `buildSenderPrefixForMessage` | `removed` | 无（不再导出） | Core trigger 只返回用户正文，不编码 Agent 身份 |

### `zhin.config.yml` 顶层键

| 键 | 稳定性 | 消费方 | 一句话 |
|----|--------|--------|--------|
| `plugins.<key>` | `stable` | `@zhin.js/cli` 装配层 | 插件启用与插件级配置 |
| `endpoints[i]` | `stable` | `@zhin.js/cli` 装配层 | 适配器实例列表（含 `master` / `trusted` / `commandPrefix`） |
| `commandPrefix` | `stable` | `MessageDispatcher` | 命令前缀，实例顶层 + endpoints 逐项覆盖 |
| `ai` | `stable` | `@zhin.js/cli` AI Host 装配 | AI/Agent 配置 |
| `http` | `stable` | `@zhin.js/http` 装配 | HTTP Host 配置 |
| `database` | `stable` | database Host 装配 | 数据库配置 |
| `speech` | `stable` | speech Host 装配 | 语音配置 |
| `log_level` | `stable` | `@zhin.js/cli` | 日志级别（`ZHIN_LOG_LEVEL` 可覆盖） |

> 其余 Host 级键（`mcp` / `a2a` / `htmlRenderer` / `assistant`）同属 stable 顶层键，完整表见 [配置概览](../configuration/index.md)。

### CLI 命令

| 命令 | 稳定性 | 来源包 | 一句话 |
|------|--------|--------|--------|
| `zhin start` | `stable` | `@zhin.js/cli` | 启动管理网关并由它拉起实例（ADR 0054）；`zhin runtime start` 是 `zhin start --foreground` 的别名 |
| `zhin setup` | `stable` | `@zhin.js/cli` | 已有项目增量配置向导 |
| `zhin doctor` | `stable` | `@zhin.js/cli` | 环境/配置体检 |
| `pnpm create zhin-app` | `stable` | `create-zhin-app` | 新建项目脚手架 |

## Internal（可读但不承诺不 break）

| API | 稳定性 | 来源包 | 一句话 |
|-----|--------|--------|--------|
| `RootRuntime` / `RootController` | `internal` | `@zhin.js/kernel` | 插件树与 generation 的根控制器 |
| `CapabilitySlot` | `internal` | `@zhin.js/kernel` | 能力槽，feature 与 projection 之间的载体 |
| `SnapshotStore` / `RuntimeSnapshot` | `internal` | `@zhin.js/kernel` | 原子快照存储，projection 的输入 |
| `AdapterIndex` | `internal` | `@zhin.js/adapter` | 适配器 projection，快照 → Endpoint 装配 |
| `CommandIndex` | `internal` | `@zhin.js/command` | 命令 projection，快照 → 命令路由表 |
| `ToolIndex` / `SkillIndex` / `McpIndex` / `PageIndex` / `LayoutIndex` 等 | `internal` | 各 feature 包 | 其余 projection，同属内部机制 |
| `defineFeatureProvider`（Feature Provider 协议） | `internal` | `@zhin.js/kernel` | 新增 feature 类型的协议，面向框架扩展者而非插件作者 |
| `MessageDispatcher` | `internal` | `@zhin.js/core/runtime` | `InboundRuntime` 持有的 generation-owned 消息分发器 |
| `EndpointRuntime` | `internal` | `@zhin.js/core/runtime` | `ImRuntime.endpoints` 持有的 generation-leased Endpoint 目录、控制与管理边界 |
| `RuntimeMessageEventSource` | `internal` | `@zhin.js/core/runtime` | `ImRuntime.messageEvents` 暴露的只读消息观察端口；发布权留在 Core |
| `endpointInboundMediaOf()` / `endpointInboundMediaRoots()` / `endpointInboundMediaOrigins()` / `AdapterIndex.inboundMediaRoots()` · `inboundMediaOrigins()` / `ImRuntime.inboundMediaRoots()` · `inboundMediaOrigins()` / `TurnInput.inboundMediaRoots` · `inboundMediaOrigins` | `internal` | `@zhin.js/adapter` · `@zhin.js/core/runtime` · `@zhin.js/agent` | 入站媒体目录的读取链：Runtime ingress 取产出端点声明的目录写进回合输入，插件作者只需实现 `inboundMedia.roots()` |
| `fetchPublicMediaBytes()` / `InboundAudioUrlTranscriber`（`transcribeUrl` 的返回含 `{ status: 'refused', code: 'speech_url_blocked' }`） | `internal` | `@zhin.js/kernel` · `@zhin.js/agent/security` · `@zhin.js/agent/runtime` | 下载用户给的媒体地址：只连公网 HTTPS（`allowHttp` 时也接受公网 HTTP，只用于平台产出的语音地址，`InboundAudioUrlOrigin` 区分来源）、按解析出的地址连接、逐跳校验重定向（调用方请求头只发给首个地址的同源）、限大小与超时（DNS 解析也受时限约束）；Speech Host 的语音下载、`voice_stt`、入站识图 `fetchUrlAsBase64` 与 core `fetchOutboundMedia`（出站从不打开 `allowHttp`）共用（#1250 第 45 / 46 批；实现在 kernel，agent 转导出） |
| Agent Host 装配（`composeZhinAgentRuntime`） | `internal` | `@zhin.js/agent/runtime` | CLI composition root 使用的装配函数；返回显式 `host` 契约，不暴露 `asPrivate` 转换口 |
| classic `ToolRuntime` / builtin policy resolver | `internal` | `@zhin.js/agent` 包内实现 | 旧独立执行链的内部机制；生产回合只使用 generation-owned `TurnToolRuntime` |
| Root Host 安装器（`*-host-installer.ts`） | `internal` | `@zhin.js/core/runtime` · `zhin.js/instance` | database / outbound / component / locale 安装器归 `@zhin.js/core/runtime`；agent（`agent/host-installer.ts`）、configuration、feature、schedule、restart、protocol（MCP / A2A）、speech、HTML 渲染安装器与 console 装配在 `packages/im/zhin/src/instance/`；装配细节随时可变 |
| `@zhin.js/harness`（Mailbox / Authority / BudgetLedger / GuardKernel / Journal） | `internal` | `@zhin.js/harness` | ADR 0048 多 Agent 协作微内核，由 `@zhin.js/agent` 装配；插件作者通过 `agent.json` 的 `collaboration` 与协作工具使用，不直接依赖 |

## Deprecated / 已迁移

| 项 | 稳定性 | 现状 | 一句话 |
|----|--------|------|--------|
| legacy `usePlugin()` / `getPlugin()` 插件体系 | `removed` | 源码与 public surface 均已删除 | 唯一入口：`definePlugin` + `zhin start` |
| `MessageCommand` / classic `CommandFeature` | `removed` | 源码与 public surface 均已删除 | 命令统一走 `command` + Runtime `CommandIndex` |
| Core `ToolFeature` / `SkillFeature` | `removed` | 源码与 public surface 均已删除 | Tool / Skill 统一走 Feature provider、generation projection 与 Agent `CapabilityIngress` |
| Agent `FeatureCapabilityIngress` | `removed` | 源码与 public surface 均已删除 | Agent 只保留读取 Runtime snapshot 的 `CapabilityIngress` |
| Agent `AgentFeature` / `MCPFeature` | `removed` | 源码与 public surface 均已删除 | Agent / MCP 声明统一由各自 Feature provider 投影为 generation-owned `AgentIndex` / `McpIndex` |
| `@zhin.js/tools` 与 Agent 作者侧 Tool bridge | `removed` | 子路径、重复 definition/context/discovery 均已删除 | Tool 创作统一使用 `@zhin.js/tool` 与 `tools/<name>/index.ts` |
| `@zhin.js/core/tool-zod` | `removed` | Core 子路径与 Zod 3 结构兼容已删除 | Tool 输入 Schema 统一由 `@zhin.js/tool` 的 Zod 4 / JSON Schema 契约拥有 |
| Core / Agent deprecated 同义 API | `removed` | 死别名、旧类型与始终失败的迁移函数已删除 | 使用 canonical Segment、Turn、Schedule、Prompt 与 executor-owned lifecycle API |
| Schedule `resolveAdapter` delivery fallback | `removed` | `TaskExecutor` 与 `deliverScheduleToAdapter` 必须注入 `NotificationRouter` | Schedule 出站由 composition root 创建的 Router 独占路由与发送权威 |
| classic adapter-derived Message generics | `removed` | `Message` / Side Event 的 adapter identity 为 Runtime 字符串 | canonical IM 契约不再反向依赖经典 `Adapter`、`Endpoint` 或 `ProcessAdapter` 类型注册表 |
| classic Plugin tree Agent discovery | `removed` | workspace 扫描接收项目根；单包扫描接收目录描述符 | 插件 Agent 由 generation Feature provider 发现，不再递归经典 `Plugin` 对象树 |
| Agent classic Plugin / Adapter runtime bridges | `removed` | 全局 Adapter registry 清理、未挂载 typing 示例与 `BotWithEditing` 已删除 | Agent 平台反馈依赖 `@zhin.js/adapter` 的 `EndpointControl` 端口；工具权限只读当前 turn 的显式消息上下文 |
| Core `ProcessAdapter` / process runtime IO | `removed` | 未被生产装配的经典内置适配器与 stdin 辅助已删除 | 本地交互由 Sandbox Adapter 与 CLI Host 提供，不再占用经典 Adapter 注册表 |
| `Adapter.Registry` / `Adapter.register` / `Adapter.Factory` | `removed` | 进程级工厂注册表及其唯一自证测试已删除 | Adapter 定义与实例只由 generation-owned `AdapterIndex` 发现和持有 |
| `Plugin.adapters` / `Plugin.injectAdapter` | `removed` | 经典 Plugin 的重复 Adapter 目录与 service-locator helper 已删除 | 当前 Endpoint 目录只能从 generation-owned `AdapterIndex` 查询 |
| classic Core `Adapter` / `Endpoint` runtime | `removed` | 类、类型、capability WeakMap、连接与生命周期 helper 及专属测试已删除 | 唯一实现是 `zhin.js/adapter` 的 `defineAdapter({ createAdapter })`、`Adapter`、结构接口 `Endpoint` / `endpointSpec` 与 generation-owned `AdapterIndex` |
| classic Core `Plugin` runtime | `removed` | Plugin 类、Context ALS、重复 Dispatcher 与入站管线均已删除 | 插件生命周期由 `@zhin.js/kernel` 的 generation snapshot 管理；IM 分发只走 `ImRuntime` |
| Kernel `PluginBase` / mutable `Feature` registry | `removed` | Plugin tree、字符串 DI、prototype extension registry 与自证测试已删除 | 生命周期统一属于 `@zhin.js/kernel`；能力发现和投影统一属于 `@zhin.js/kernel` |
| Kernel global Schedule getters/setters | `removed` | `get/setScheduleEngine` 与 `get/setScheduler` 已删除 | 每个 `ScheduleJobEngine` 私有持有并销毁自己的调度引擎，Host 调度走 generation-owned token |
| `bootstrapNode` / `zhin.js/node` | `removed` | 不再导出 | 唯一启动入口：`zhin start` |
| `AgentOrchestrator` / `ResourceHub` | `removed` | 兼容名称不再导出 | 能力注册改用 `AgentResourceHub`；多 Agent 协作改走 `@zhin.js/harness`（ADR 0048） |
| 「`host` 插件」叙事 | `deprecated` | 文档已收口 | Host 能力改为 token 化（见上表 Host Token），不再是插件概念 |
| `runSupervisedInstance`（`@zhin.js/gateway/supervisor`） | `deprecated` | 保留导出，CLI 已不调用 | `zhin start` / `zhin runtime start` 由 `@zhin.js/gateway/server` 的 `runGateway` 启动网关并监管实例；新代码改用 `runGateway`，一个 minor 周期后删除（#1250） |
| `examples/test-bot` 作为用户路径 | `deprecated` | 维护者厨房水槽 | 用户路径为 minimal-bot（Stable）→ full-bot（L4），勿把 test-bot 配置当模板 |
| `plugin.yml` / Core `PluginManifest` | `removed` | 构建识别、源码类型与仓库重复清单均已删除 | 插件身份与清单只认严格校验的 `package.json#zhin` |

## 判定规则（新增 API 放哪档）

按顺序问三个问题：

1. **这是插件作者/用户会直接写的东西吗？**（define\* 函数、约定目录、配置键、CLI 命令、Host token）
   → 是：默认 **Stable Public**。AI/Console 等尚未收敛的创作面先标 `experimental`，收敛后升 `stable`。
2. **这是快照 → projection → 装配链路里的机制吗？**（`*Index`、`SnapshotStore`、`CapabilitySlot`、installer、dispatcher、Feature Provider 协议）
   → 是：默认 **Internal**。内部机制即使被导出（跨包复用）也不因导出而变成 public。
3. **要删除/替换一个已有 public API？**
   → 先标 `deprecated`（JSDoc `@deprecated` + 本清单移动 + changelog 明示），**保留至少一个 minor 周期**再删除；删除本身属 breaking，走 major 或按仓库发版约定处理。

兜底：拿不准的按 **Internal** 处理——从 internal 升 public 不 break 任何人，反过来则是 breaking。

相关文档：[代码约定](./conventions.md)、[开发流程与门禁](./development.md)、[插件模型](../concepts/plugin-model.md)。

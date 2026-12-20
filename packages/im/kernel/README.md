# @zhin.js/kernel

Zhin 的内核，所有插件、Feature 包和 Host 的共同底座，只依赖 `@zhin.js/logger` 与 `@zhin.js/schedule`。三部分：

- **插件模型**：Plugin tree、Scope、Capability Slot、不可变 RuntimeSnapshot、generation lease、handoff 与 RootController，以及数据库、出站、收件箱、定时等 Host 契约 token。
- **Feature 机制**：Feature provider 契约、约定目录发现与 owner-aware 投影（源码在 `src/feature/`）。
- **通用原语**：`ScheduleEngine`、`ZhinError`、IM 会话键、脱敏、SSRF 与受控下载、模板路径等。

子路径 `@zhin.js/kernel/js-runtime` 是 Zhin 适配 JavaScript 运行时（Node.js、Bun）的唯一位置，见下文「运行时适配」。

kernel 不依赖任何 IM 层（`core`、`agent`、`im-contract` 等）；YAML、AJV、watcher、模块加载与热重载属于 `@zhin.js/runtime`。普通插件从 `zhin.js` 导入即可，Feature 包作者和适配器（`declare module '@zhin.js/kernel'` 增补 `AdapterRegistry`）直接依赖本包。

```ts
import { createToken, definePlugin, defineFeatureProvider, RootController } from '@zhin.js/kernel';
```

`PluginSetupContext.addFeature(feature, localName, definition)` 是约定目录之外的内存
Capability 写入口。它仍由上层 Runtime 交给对应 Feature provider 校验和投影；Feature
通过 `authoring.setupMethod` 和 module augmentation 提供强类型 `addCommand`、
`addComponent`、`addTool` 等别名。内核只保存通用注册记录，不理解 IM。

## 生命周期

```text
prepare shadow state -> validate -> handoff -> atomic commit
  -> new work leases new snapshot -> old generation drains -> dispose
```

局部 HMR 只缩小 prepare/setup/dispose 范围；每次 commit 始终发布完整一致的 snapshot。
长期 socket、worker 或 admission loop 必须参加 generation handoff，不能成为模块级副作用。

`SnapshotReader.acquire()` 返回的 `SnapshotLease.retirementSignal` 在该运行代被新一代替换、
或 Root 关闭时同步触发，即使仍有 lease 持有旧资源。它供交互等待等需要随代结束的操作主动取消；
不会代替 `lease.release()`、强制中断普通旧操作或提前销毁资源。被拒绝的候选不会触发当前代的信号。

YAML、AJV、watcher、IM 与 AI 都属于上层 adapter 或 Runtime。

## Feature 机制

Feature provider 的公共契约与 owner-aware Capability 发现器。Feature 包通过它定义目录约定、definition 校验、Runtime projection 和可选构建计划。领域 Feature 依赖 kernel，kernel 不反向依赖任何 Feature。

### 处理管线

```text
Plugin package root
  -> SourceConvention.discover
  -> SourceConvention.load
  -> FeatureAuthoring.validate
  -> CapabilitySlot
  -> FeatureRuntime.project
  -> generation-scoped projection
```

Command、Middleware、Component、Tool、Skill、Agent、Page 等都应是独立 Feature，而不是内核里的硬编码枚举。

### 核心 API

| API | 用途 |
|---|---|
| `defineFeatureProvider()` | 校验并冻结 Feature provider contract |
| `SourceConvention` | 定义约定目录、文件筛选、加载方式与 server/client target |
| `FeatureDiscovery` | 按 Plugin owner 扫描、校验并生成稳定 Capability Slot |
| `FeatureCatalog` | 在一个 generation 内检测 Feature provider identity 冲突 |
| `FeatureRuntime.project()` | 从 Slot 构造只读索引、matcher 或 manifest 等派生物 |
| `FeatureBuildAdapter` | 将 source 映射为可选构建产物计划 |
| `directoryModules()` | 按声明式目录布局发现固定 `index.ts(x)` 并加载 default export |
| `createConstructionContext()` | 仅提供 owner/config/generation/signal/use 的 transport 创建上下文，不提供 `project` |
| `createCapabilityContext()` | 从 immutable snapshot 建立 owner/config/resource 执行上下文 |
| `OwnerCapabilityIndex` | nearest-owner resolve、visible view 与稳定 qualified name |

插件子树重载默认重新构建 Feature 投影，因为执行索引可能捕获构建时的完整 snapshot。
只有不依赖其他 owner 旧投影的外部资源持有者，才可声明
`runtime.retain: 'when-owner-unchanged'`：该 Feature 的 owner 作用域、配置或自身能力发生变化时仍会重建，
未变的 transport 可以共享生命周期租约，避免无关插件配置更新重新登录账号。
Adapter provider 使用此声明；Handler、Command 等执行上下文索引不应因此复用旧 snapshot。
此声明描述子树或能力文件重载的复用资格，不替代 generation 准入和失败补偿。

### 定义 Feature

```ts
import { defineFeatureProvider, featureId } from '@zhin.js/kernel';

export default defineFeatureProvider({
  protocol: 1,
  id: featureId('acme.task'),
  authoring: {
    setupMethod: 'addTask',
    conventions: [taskFiles],
    validate: (value, context) => parseTask(value, context.source),
  },
  runtime: {
    project: (slots, { snapshot }) => ({
      value: TaskIndex.create(slots, snapshot),
    }),
  },
});
```

`setupMethod` 可选，必须是 `addXxx`。声明后 Runtime 会把它安装到
`PluginSetupContext`，并将调用转成同一条 validate → CapabilitySlot → project 管线；
Feature 包应同时用 module augmentation 声明该方法的 TypeScript 类型。

Provider 本身应是纯 definition。`project()` 只能建立 generation-scoped 派生物，不能写入模块级 registry；若 projection 持有资源，必须返回 `dispose`。

Projection 也可以返回 generation `handoff` participant。Runtime 在 publish 前按 owner 顺序执行候选 `activateNext(signal)` readiness；失败时逆序 `deactivateNext()`。旧代在整个 shadow transaction 中不被触碰，外部准入只由 snapshot commit 原子切换。

普通 TypeScript 目录约定与 execution context 由 kernel 的 Feature 机制复用，但文件语义、definition brand、排序和执行仍归具体 Feature 所有。Command、Middleware、Component 因此不需要复制扫描器和 Resource lookup，也不会把领域枚举塞回内核。

`directoryModules()` 只发现命名目录的固定 `index` 入口，并把同目录其他文件作为相关 helper 跟踪。`OwnerCapabilityIndex` 只表达 Plugin tree 继承，不知道 Tool、Skill、Agent 等领域枚举。

### Identity 与冲突

- Capability identity 为 `(owner PluginId, FeatureId, localName)`。
- 同一 package 可挂载为多个 Plugin instance，因此冲突按 owner 隔离。
- 同一 owner 下重复 local name 或重复 source 会使整个 shadow generation 失败。
- 选择性 HMR 仍枚举完整目录用于冲突检查，但只 load 被选择的 definition。

### Host Port

`DiscoveryHost` 是唯一 I/O 边界：`list()` 枚举目录，`loadModule()` 加载 Server TS/JS 模块，`readText()` 加载 Markdown/JSON 文本。可选 `loadClientModule()` 只返回 Page/Layout 等浏览器源码的静态 build artifact，不得在 Node 中执行它们。生产使用预编译 ESM host；开发期可选择 Runtime 内的 Node 原生 TS/watcher adapter。Client compiler 仍是独立 adapter，Node 不执行 TSX。

## 可选管理员任务端口

`PluginTaskProvider` 与 `pluginTaskProviderToken` 定义插件自己的管理员任务服务：插件通过 `provide()` 发布，Host 从当前运行代的所属 Scope 读取，不额外建立调度器。聊天发送者的个人任务不进入这个端口。

任务快照包含真实任务、`revision` 与有界持久 `receipts`。创建或修改提交客户端操作 UUID 和原 `expectedRevision`；同一操作必须按相同内容幂等核对，不同内容复用 ID 或过期版本均应拒绝。回执确认的是持久命令，不是外部消息投递。未拿到响应时先只读核对，不能自动重发。服务必须携带 `generationAdmissionSource` 并参与实例退役。

`PluginTaskError.message` 是可以向管理员展示的业务说明，不应含凭据或原始异常。Host 自己的输入、权限与运行代校验使用固定说明，普通异常不直接暴露。任务使用已有 `DeliveryTarget` 保留完整账号、会话、父容器与话题；`actions` 只列实际支持的操作，`unknown` 状态不能被包装成可安全重试。

## 发布冷却读取（例外）

`readProjectReleaseCooldown`、`parseWorkspaceReleaseSettings`、`isReleaseExcluded`、`compareReleaseVersions`
（`src/release-cooldown-policy.ts`，#1250）读取项目的 pnpm 发布冷却（`minimumReleaseAge`）：只读
`package.json`、`pnpm-workspace.yaml`（只认 `minimumReleaseAge` / `minimumReleaseAgeExclude` 两个顶层键的行解析）、
项目 `.npmrc`，并查看锁文件是否存在以判断包管理器。它放在这里，是因为 CLI、脚手架与 Console Host
（`packages/host/http`）需要同一套规则，而按架构分层它们能共同导入的底层包只有本包。它不参与 Plugin tree、
generation 或任何运行时状态，也不引入生产依赖；不要在此基础上扩展通用的配置解析或文件发现。

## ScheduleEngine

`ScheduleEngine` 负责解析 cron、农历、节假日和散列时间。插件通过 owner-scoped `scheduleHostToken` 注册任务，由 composition root 管理 generation 生命周期。

```ts
import { ScheduleEngine } from '@zhin.js/kernel';

const engine = new ScheduleEngine({
  timezone: 'Asia/Shanghai',
  onError: (error, jobId) => console.error(jobId, error),
});

// register(id, kind, callback, options) 立即生效并返回取消函数；没有单独的 start()。
// kind: 'solar' | 'lunar' | 'workday' | 'freeDay' | 'holiday' | 'scatter' | 'every' | 'at'
const cancel = engine.register('daily-report', 'solar', (ctx) => sendDailyReport(ctx.scheduledAt), {
  cron: '0 9 * * *',
});
engine.register('poll', 'every', () => poll(), { everyMs: 60_000 });

engine.pause('daily-report');
engine.resume('daily-report');
engine.getStatus();   // MemoryScheduleRegistration[]
cancel();             // 等价于 engine.unregister('daily-report')
engine.dispose();
```

## 错误与工具

`ZhinError` 是带 `code`、`timestamp`、`context` 的结构化错误基类。

```ts
import { renderTemplatePaths, Time, ZhinError } from '@zhin.js/kernel';

renderTemplatePaths('你好 ${sender.name}，1+1=${1+1}', { sender: { name: 'Alice' } });
// => '你好 Alice，1+1=${1+1}'
```

`renderTemplatePaths` 只做白名单路径查找：占位符必须是纯属性路径（`a.b[0].c`），并且沿自有可枚举数据属性解析到已定义的非函数值才会被替换；表达式、函数调用、未知名称一律原样保留，不执行任何代码。

IM identity 使用 `resolveIMSceneIdForSession`、`resolveIMSceneSessionId` 和 `resolveIMSessionId`，避免不同上层包各自实现会话键规则；读取会话键用 `@zhin.js/console-protocol` 的 `parseConversationSessionKey`。可中断延时 `sleep`、`parseRetryAfterMs` 与 `computeBackoffDelay` 在 `@zhin.js/kernel`（插件经 `zhin.js` 导入）。`isHeartbeatEmpty` 判断 `HEARTBEAT.md` 是否没有可执行行。

## 主要导出

| 导出 | 职责 |
|------|------|
| `ScheduleEngine` | 内存任务计划与日期规则解析 |
| `ZhinError` | 结构化错误基类 |
| `resolveIMSessionId` | canonical IM 会话 identity |
| `renderTemplatePaths` | `${path}` 白名单路径替换（不求值） |
| `isHeartbeatEmpty` | 心跳文件是否为空 |
| `Time` | 时间常量与格式化 |

## 运行时适配（`@zhin.js/kernel/js-runtime`）

其他包通过 `currentRuntime()` 拿到运行时画像，不自己判断 `globalThis.Bun`、`process.versions.*`、`process.execPath`
或 `node:module` 的钩子 API；`pnpm check:runtime-branches` 检查这一点。主入口不引用它，浏览器打包不受影响。

```ts
import { currentRuntime } from '@zhin.js/kernel/js-runtime';

const runtime = currentRuntime();
runtime.assertSupported('zhin start');   // Node >=22.19.0 / Bun >=1.5.0
runtime.installModuleHooks(hooks);       // Node registerHooks / register，Bun.plugin
runtime.childCommand({ entry, args });   // 子进程命令，Bun 上丢掉 Node 专有参数
runtime.stripTypeScriptTypes(source);    // 按运行时自己的方式剥离类型，语法错误时抛出
```

新增运行时（如 Deno）时在 `src/js-runtime/adapters/` 加一个适配器，并在 `detectRuntime()` 里识别它。

## 开发验证

```bash
pnpm --filter @zhin.js/kernel test
pnpm --filter @zhin.js/kernel build
```

详细契约见 [Generation 生命周期](../../../docs/concepts/generation-lifecycle.md)、[插件模型](../../../docs/concepts/plugin-model.md)与[配置即数据](../../../docs/concepts/config-as-data.md)。

MIT License

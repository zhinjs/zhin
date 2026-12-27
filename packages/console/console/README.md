# @zhin.js/console

Zhin Console 的契约包，三个入口：

| 入口 | 内容 |
| --- | --- |
| `@zhin.js/console` | 零依赖 wire contract：RPC 名称、payload 字段、Console 访问控制的权限目录与权限表 |
| `@zhin.js/console/plugin` | 插件 Page / Layout manifest、路由与导航契约（`definePage` 等），零依赖 |
| `@zhin.js/console/entries` | 浏览器入口注册 API 与 `GET /entries` 的类型和常量；`react` 是可选 peer，只有类型引用 `ReactNode` |

## 主入口（wire contract）

Zhin Console 的零依赖 wire contract：规范 RPC 名称、payload 字段，以及 Console 访问控制（[ADR 0049](../../../docs/adr/0049-console-rbac.md)）的权限目录与权限表。

### 权限

每个 Console RPC、每条 `{base}` 下的 HTTP 路由、每个由 Host 认证的 WebSocket 都必须在本包的权限表里登记；没登记的对所有已登录主体（包括所有者）一律拒绝。新增路由、RPC 或 Socket 时在这里加一行。

| 导出 | 内容 |
| --- | --- |
| `CONSOLE_PERMISSIONS` / `CONSOLE_PERMISSION_LIST` | 内置权限目录（`status.view`、`endpoint.*`、`feature.*`、`agent.*`、`plugin.manage`、`ops.*`、`iam.*` 等） |
| `CONSOLE_BUILTIN_ROLES` / `CONSOLE_BUILTIN_ROLE_NAMES` | 内置角色 `owner` / `admin` / `operator` / `viewer` 及其权限 |
| `CONSOLE_SCOPED_PERMISSIONS`、`CONSOLE_WRITE_PERMISSIONS` | 可绑定到适配器 / 账号作用域的权限；写类权限（写操作记入审计） |
| `CONSOLE_RPC_PERMISSIONS`、`resolveConsoleRpcPermission()` | RPC 类型 → 权限；插件 RPC（`plugin.<id>.*`）按插件声明的权限逐方法检查 |
| `CONSOLE_HTTP_PERMISSIONS`、`resolveConsoleHttpPermission()` | `{base}` 相对路径与方法 → 权限 |
| `CONSOLE_WS_PERMISSIONS`、`resolveConsoleWsPermission()` | 由 Host 认证的 WebSocket 路径 → 权限（如 `/sandbox` 需要 `endpoint.operate`） |
| `bindingScopeCovers()`、`grantsAllow()`、`featureScopeTarget()` | 全局 / 适配器 / 账号绑定的作用域判断；会话键按所属账号计 |
| `CONSOLE_PLUGIN_PERMISSION_LEVELS`、`inferConsolePluginPermissionLevel()` 等 | 插件权限（`<插件>:<动作>`）的级别 `read` / `operate` / `manage`，内置角色经 `plugin.perms.*` 按级别授予 |
| `IAM_RPC`、`ONBOARDING_RPC`、`CONSOLE_AUTH_ROUTES` | 账号、角色、令牌、审计 RPC，引导 RPC，`/auth/*` 路由 |
| `GATEWAY_RPC`（`GATEWAY_PACKAGES_RPC`、`GATEWAY_INSTANCE_RPC`、`GATEWAY_PLUGINS_RPC`、`GATEWAY_VERSION_RPC`）、`GATEWAY_RPC_PERMISSIONS` | 管理网关自己处理的 `gateway.*` RPC：依赖事务、实例起停与日志、插件声明、只读版本检查（`gateway.version.check`） |
| `FEATURE_RPC`、`FEATURE_RPC_PERMISSIONS` | 分层功能配置 `feature.*`（全局 / 适配器 / 账号 / 会话，ADR 0050 / 0055） |
| `CHAT_BLOCKS_RPC` | 黑名单 `chat-blocks.list` / `add` / `remove`（`iam.manage`） |
| `CHAT_ROLES_RPC`、`CONSOLE_CHAT_ROLES` | 聊天角色 `chat-roles.list` / `grant` / `revoke`（`iam.manage`，ADR 0056） |
| `CONSOLE_PAGE_SECTIONS` | Console 导航分区（ADR 0052） |

完整的页面与权限说明见 [访问控制](../../../docs/console/access-control.md)。

### Wire 约定

Host 只接受常量表声明的 canonical RPC 名称和顶层 camelCase payload。Inbox 响应也只暴露 camelCase DTO；数据库 snake_case 行只存在于 Host 内部。平台与运行时差异不应进入本包。

Client transport 直接消费 canonical dot-named push；需要持久化 Inbox 时调用 `parseConsoleInboxEvent()` 校验事件形状。

### Event stream

`ConsoleEventEnvelope` 是 SSE 与 `GET /api/events/history` 共用的权威事件形状，身份为 `(runtimeId, eventId)`。`parseConsoleSseFrame()` 按标准 SSE 规则保留 `event:` 和 `id:`，并读取 Zhin 的 `runtime:` / `timestamp:` 扩展字段。

历史响应使用 `ConsoleEventHistoryPage`。当 `gap=true` 时，调用方必须从对应领域的 HTTP 投影完整重同步，不能把当前有界后缀误认为完整历史。

通知投影使用 `ConsoleInboxNoticesQuery` / `ConsoleInboxNoticesResult`；传入 `unreadOnly: true` 可从持久化 Inbox 重建未读通知，而不是依赖本地实时内存。

消息诊断中的 `dispatchStatus: 'limited'` 表示命令执行预算拒绝，仍属于已匹配命令，不能回落为 AI 输入。
`limit.reason` 为 `cooldown`、`busy`、`capacity`、`operation_unavailable`、`identity_unavailable` 或
`service_unavailable`。只有冷却含 `retryAfterMs`（剩余毫秒）；`busy` 不推测任务结束时间。
它与最终投递回执独立：拒绝说明本身仍可发送成功，也可能投递失败。


`CONFIG_RPC.EXPLAIN` (`config:explain`) is a read of saved-field metadata that requires `ops.config.read`.
It requires an exact `instanceKey` and the saved source's `expectedRevision`.
`ConsoleConfigExplanation` binds the response to that file/project revision and generation;
its `ConsoleConfigFieldEvidence` paths are static Schema property arrays, with candidate
origins and current-generation agreement only. It never contains values, defaults,
environment variable names/expanded values, or historical generation origins. Unsupported
instances/schemas return a bounded reason and no partial fields.

首版仅解释静态对象中的标量字段；固定字符串常量联合（Console 表单作为选项编辑的 `anyOf` + `const`）按字符串标量解释，元素为标量的列表（如框架注入的 `disabledCommands`）整体作为一个字段解释。除此之外，Schema 任一处含对象数组、元组、字典、组合分支或引用时，
整份解释返回 `complex-schema`，不返回部分标量证据。这不影响已有配置读取、校验或源码编辑，
也不表示复杂表单或默认来源已完整支持。字段数量、路径深度与响应大小超限同样明确返回
`bound-exceeded`，不静默截断。未声明 Schema 的插件返回 `schema-unavailable`。

当前仓库中 Reminder、Repeater 的对象/标量声明属于该范围；Calendar 的 provider union
会触发 `complex-schema`，GroupSuite、RSS 未声明配置 Schema，返回 `schema-unavailable`。
这些是当前声明的覆盖示例，不保证未来插件新增复杂字段后仍可解释。

## 插件页面契约（`@zhin.js/console/plugin`）

Console Plugin Runtime 的零依赖 wire contract。它定义 Page metadata、Page/Layout manifest、
canonical route、Navigation node 与 Shell slot props，不依赖 AI、React、Router 或构建器。

```tsx
import { definePage } from '@zhin.js/console/plugin';

export const meta = definePage({
  title: 'Service status',
  icon: 'Activity',
  order: 10,
  requiredPermissions: ['status:read'],
});

export default function StatusPage() {
  return null;
}
```

`definePage()` 只验证并冻结 metadata，不注册页面，也不能覆盖 route。
`pageRoute(owner, root, localName)` 是路由的 SSOT：Root 页面为 `/p-<name>`，child 页面为
`/<plugin-path>/p-<name>`。模块 URL 与 hash 来自可选 Client Build adapter。

```bash
pnpm --filter @zhin.js/console build
pnpm --filter @zhin.js/console/plugin test
```

## 浏览器入口类型（`@zhin.js/console/entries`）

Remote Console **浏览器侧共享类型与常量**，供 `@zhin.js/client`、`@zhin.js/pagemanager` 与 zhin-console 共用。除常量外无运行时逻辑。

| 导出 | 说明 |
|------|------|
| `PluginRegisterHostApi`、`ConsolePluginRegister` | 入口模块 `register(api)` 收到的宿主 API：`React`、`addRoute`、`addTool`，以及可选的 `removeRoute` / `removeTool`（供入口重载时移除已消失入口的注册） |
| `PluginAddRouteInput`、`PluginAddToolInput` | `addRoute` / `addTool` 的入参 |
| `ConsoleClientEntry`、`ConsoleEntriesResponse`、`ConsoleEntry` | `GET /entries` 的返回形状 |
| `DEFAULT_CONSOLE_BASE_PATH`、`CONSOLE_HOST_REACT_NAMESPACE_KEY`、`CONSOLE_SHARED_MODULES_KEY` | 路径与宿主共享模块的全局键 |

页面元数据（`definePage`、`definePageBlueprint`）不在这个入口，请从 `@zhin.js/console/plugin` 导入。

`react` 是可选 peer：仅类型声明引用 `ReactNode`。

领域术语与关系图见 **[../pagemanager/CONTEXT.md](../pagemanager/CONTEXT.md)**。

```bash
pnpm --filter @zhin.js/console build
```

## Feature providers（`pages/`）

`package.json#zhin.providers` 带两个具名 Feature provider（只在 Node 端加载，依赖 `@zhin.js/kernel`；浏览器入口不受影响）：

| provider | 发现的目录 | 子路径 |
| --- | --- | --- |
| `page` | `pages/<name>/index.ts(x)` | `@zhin.js/console/feature/page`（`PageIndex` 等 Provider 内部 API，仅限 Node；`definePage` 在 `/plugin`） |
| `layout` | `pages/nav/`、`pages/footer/` | `@zhin.js/console/feature/layout` |

插件在 `zhin.features` 里写 `{ "package": "@zhin.js/console", "feature": "page" }`（Layout 同理）。

### Page

标准 Page Feature provider。它把插件或项目根的平面 `pages/*/index.ts|tsx` 发现为 owner-bound Page manifest，并从 Plugin path 确定性生成 route；未加 `$` 的文件不会被加载为页面。

#### Convention

- `pages/status.tsx` -> localName `status`。
- Root route 为 `/p-status`；`root/a/b` 的 route 为 `/a/b/p-status`。
- 首版不递归，不支持 `index`、`[param]` 或 route metadata override。
- `pages/nav/`、`pages/footer/` 由 Layout Feature 处理，不属于普通 Page。

#### Client Boundary

Page TS/TSX 是浏览器模块，provider 从不调用 `loadModule()`。Discovery 必须由 `ModuleRuntime.loadClientModule()` 提供已经静态提取的 `{ module, hash, metadata }` artifact；缺少 adapter 会明确失败。

生产 adapter 应读取预构建 `pages.manifest.json` 与 chunks。开发 adapter 可使用 TypeScript AST transform，并为 module URL 提供 HMR。编译器不是本包依赖。

#### Projection

`PageIndex` 是 generation-scoped immutable projection，提供 `list()`、`ownedBy()` 和 `route()`。Page source、route record、导航 leaf 都使用同一个 Capability identity。

#### HMR

单个 Page 文件变化只替换对应 slot，再原子发布新 `PageIndex`。编译失败时 generation 不提交，旧页面继续有效；服务端 Plugin setup 不重跑。

### Layout

Console Shell Layout slot 的标准 Feature provider。Layout 与 Page 共用 `pages/`，但只发现两个保留目录：`nav/` 和 `footer/`。

#### Semantics

- `pages/nav/index.tsx` / `index.ts` -> slot `nav`。
- `pages/footer/index.tsx` / `index.ts` -> slot `footer`。
- slot 按当前 route owner 向最近祖先继承。
- `LayoutIndex.chain()` 返回从最近 override 到 Root override 的完整回退链，供 Shell Error Boundary 逐级回退。

Layout renderer 只控制 Shell 分配的 semantic region，不拥有 Router、权限模型、Navigation tree 或 Content Outlet。

#### Client Boundary

Layout TSX 不在 Node 运行。Client Module adapter 提供 `{ module, hash }` artifact；本包不依赖 React、bundler 或编译器。

#### HMR

slot 文件变化只替换该 Layout Capability。当前 route 和 Page state 由 Console Shell 保留；新 renderer 失败时 Shell 可沿 `chain()` 回退到祖先或内置 renderer。

# Zhin.js Copilot Instructions

优先阅读根目录 `AGENTS.md`。它是仓库级入口。

> **Plugin Runtime 为准。** 新插件只用顶层 `command` 等短名（单文件）或 `definePlugin` + 约定目录。  
> **禁止**教 / 写 `usePlugin()`、`MessageCommand`、`bootstrapNode` / `zhin.js/node`。  
> 插件创作面：`.github/instructions/zhin-plugin.instructions.md`  
> 标准流程：skill `zhin-plugin-standard-development`  
> 迁移旧代码：skill `migrate-zhin-plugin-runtime`

## 常驻约束

- pnpm workspace monorepo，不用 git submodule。
- TypeScript 本地相对导入必须带 `.js` 扩展名。
- 新插件：`plugin.ts`（如果有）可以 default-export `definePlugin()`，也可以只在顶层调用 `command` / `handler` / `middleware` / `component` / `schedule`（名字在前，如 `handler('on-join', 'notice.receive', fn)`），两者可并存，都没有会报错；包名去掉 scope 后不是合法插件名（如 `zhin.js-foo`）时必须写 `definePlugin({ name })`；只有约定目录时可省略 `plugin.ts` 与 `zhin.entry`；拆成多文件时能力按目录发现。
- IM 出站：`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`；禁止旁路。
- 分层：`basic → kernel → ai → core → agent → zhin`（实例装配根 `packages/im/zhin/src/instance/` 可跨层装配；`@zhin.js/cli` 与 `@zhin.js/gateway` 不得导入 IM 层，ADR 0054）。
- 启动：`zhin start`（ADR 0054）启动管理网关 `@zhin.js/gateway`，由网关监管 Zhin 实例；默认后台运行，`--foreground` 前台运行（生产模板、`pnpm start`）；`zhin runtime start` 是前台别名；`--standalone` 只用于测试与开发。Console 认证与项目数据库的 `console_*` 表归网关，实例只接收网关转发的主体并做授权。
- 改架构前读 `docs/concepts/architecture.md`、`docs/contributing/repo-structure.md`。

## 最小创作面示例

```typescript
// plugin.ts
import { definePlugin } from 'zhin.js';

export default definePlugin({
  name: 'my-plugin',
  metadata: { displayName: 'My Plugin' },
  setup(context) {
    context.lifecycle.add(() => { /* cleanup */ });
  },
});
```

```typescript
// commands/hello/[name]/index.ts — 路径即路由，类型在 params 中声明
import { command } from 'zhin.js/command';

export default command({
  description: '打招呼',
  params: {
    name: { type: 'string', description: '名字' },
  },
  execute({ params }) {
    return `你好，${params.name}！`;
  },
});
```

单文件 demo：`examples/single-file-bot/plugin.ts`（`command('hello', fn, opts)`；挪到约定目录时是同一个调用去掉名字：`export default command(fn, opts)`；`setup({ addCommand })` 只用于运行时才确定名字的注册）。

## 约定目录

| 目录 | API |
|------|-----|
| `commands/**/*/index.ts` | `command()` |
| `middlewares/*/index.ts` | `middleware()` |
| `handlers/<name>/index.ts` | `handler()` |
| `components/*/index.tsx` | `component()` |
| `tools/<name>/index.ts` | `defineAgentTool()` |
| `hooks/<name>/index.ts` | `defineHook()` (reserved, not loaded yet) |
| `mcps/<name>/index.ts` | `defineMcp()` |
| `schedules/<name>/index.ts` | `schedule()` |
| `agents/<agent>/tools/<name>/index.ts` | Agent-private `defineAgentTool()` |
| `skills/<skill>/tools/<name>/index.ts` | Skill-private `defineAgentTool()` |
| `agents/<agent>/skills/<skill>/tools/<name>/index.ts` | Agent-Skill-private `defineAgentTool()` |
| `pages/*/index.tsx` | `definePage()` |
| `skills/<name>/SKILL.md` | Skill |
| `agents/<name>/agent.json` | Agent 元数据；同目录包含 `system.md`、`boundaries.md`、`conventions.md` |

`package.json#zhin` 声明 `entry` / `features`。详情见 instructions 文件。

## 开发工作流

```bash
pnpm build                    # turbo：basic → packages → plugins
pnpm --filter @zhin.js/core build
pnpm test / pnpm test:watch / pnpm test:coverage
pnpm dev                      # examples/minimal-bot（Stable）
pnpm dev:full                 # examples/full-bot（L4）
pnpm release / pnpm bump / pnpm pub   # changesets
```

测试：Vitest globals、`**/*.test.ts`。覆盖率阈值见根 `vitest.config.ts`。

## Host / 资源

- Host 由实例装配根 `zhin.js/instance` 装配（网关拉起实例）；插件侧 `context.resources.has(token)` 再 `use(token)`。
- Console 访问控制（ADR 0049）：账号与 API 令牌在数据库里，`http.token` 只是初始化令牌，`http.tokens` 已删除。新增 `/api` 路由或 Console RPC 时在 `@zhin.js/console` 权限表登记权限；插件自己的 Webhook / 反向 WS 用 `ws(path, { auth: 'protocol' })` 并自行校验凭据（`verifyProtocolAccessToken`）。
- HTTP 路由契约（ADR 0054 §2）：`http.route(method, path, (request, { url, params, principal, remoteAddress }) => Response)`，收 Web 标准 `Request`、返回 `Response`；流式（SSE）用 `createResponseStream()` 作为响应体；WebSocket 收 `WsConnection`（`send` / `close` / `onMessage` / `onClose` / `bufferedAmount`）。插件不导入 `node:http` / `ws`；Node 监听器在 `@zhin.js/http/node`。

```ts
http.route('POST', '/my-plugin/webhook', async (request, { url, remoteAddress }) => {
  if (!verifyProtocolAccessToken(token, { headers: request.headers, url, remoteAddress })) return new Response('Forbidden', { status: 403 });
  return jsonResponse(200, { ok: true, body: await readJsonBody(request) });
});
http.ws('/my-plugin/ws', { auth: 'protocol' }).onConnection((connection) => {
  if (!verifyProtocolAccessToken(token, connection)) return connection.close(4003, 'Unauthorized');
  connection.onMessage((data) => connection.send(data));
});
```
- 定时：`scheduleHostToken.register` + `context.lifecycle.add(dispose)`（见 skill assets/cron-template）。
- 配置：插件自有字段写 `schema.json`，`context.config.get()` 读取。
- 代级状态通过 snapshot Resource / 当前 operation 的 Generation View 解析；禁止新增模块级单例或 `createGenerationStore`。

## 适配器要点

- 默认导出 `defineAdapter({ capabilities, createAdapter })`，创建管理账号的 `Adapter` 子类。
- Endpoint 继承真实 SDK／实质协议 Client，以 `endpointSpec` 实现结构规范；通过 `events.run` 跟踪完整原生回调，`events.message` 投影消息。
- `send({ conversation, payload })` 在平台边界完成协议转换，返回确认的消息 ID 或有序 `{ parts }` 投递证据；不要绕过统一发送链路。
- WebSocket、SSE、心跳和重连使用 `createEndpointLifecycle`；账号状态归 Adapter，IO 和 pending 请求归实际 Client。
- 完整契约与可运行示例见 `docs/authoring/adapters.md`。

## JSX

服务端 JSX 统一使用 `jsxImportSource: "zhin.js"` / `zhin.js/jsx`；组件能力从 `zhin.js/component` 导入，样式组件从可选 `@zhin.js/components` 导入。工具类可用 `@zhin.js/components/tailwind` 转内联样式，图片引擎为 `@zhin.js/components/html` → `@pixel.js/shotium`；不直接导入 CSS 或使用预处理器。

## 已弃用（勿在新代码使用）

| API | 替代 |
|-----|------|
| `usePlugin` / `getPlugin` / `MessageCommand` | `definePlugin` / `command` |
| `bootstrapNode` / `zhin.js/node` | `zhin start`（网关 + 受监管实例；`zhin runtime start` = 前台别名） |
| `addCron(new Cron)` / 经典 `useContext` | `scheduleHostToken` / `context.resources` |
| `examples/test-bot` 当作用户模板 | `minimal-bot` → `full-bot` |

清单 SSOT：`docs/contributing/public-api-surface.md`。

## 参考

- `AGENTS.md`、`CLAUDE.md`
- `docs/getting-started/first-plugin.md`、`docs/authoring/define-plugin.md`
- `.github/skills/zhin-plugin-standard-development/`
- `.github/skills/migrate-zhin-plugin-runtime/`

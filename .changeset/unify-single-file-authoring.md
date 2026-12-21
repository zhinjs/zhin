---
'zhin.js': patch
'@zhin.js/runtime': patch
'@zhin.js/command': patch
'@zhin.js/core': patch
---

统一单文件和约定目录的能力写法：两处都用同一个 `defineX(...)`，只是名字来源不同。目录里 `export default defineCommand(...)`（名字取目录名），`plugin.ts` 里 `export const hello = defineCommand(...)`（名字取导出名）。

- `plugin.ts` 同时 `export default definePlugin(...)` 时，命名导出的能力现在也会注册（以前会被静默忽略）；同一个定义在 `setup` 里再 `addCommand` 一次不会重复注册。
- `zhin.js` 根入口直接导出 `defineCommand`、`defineHandler`、`defineMiddleware`、`defineSchedule`，两种写法共用一个 import。
- `defineCommand(execute, options)` 新增简写；`zhin.js/handler` 的 `defineHandler` 支持 `(event, handle)` 和 `(handle)` 简写。
- 入口的命名导出也能声明已挂载 Feature 的其他能力（如 `defineAgentTool`）。
- 顶层 `command()` / `handler()` / `middleware()` / `schedule()` 和 `component(name, render)` 标记为弃用，仍可使用。

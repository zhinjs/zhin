---
'zhin.js': patch
'@zhin.js/runtime': patch
'@zhin.js/command': patch
'@zhin.js/core': patch
'@zhin.js/schedule-feature': patch
'@zhin.js/cli': patch
'@zhin.js/scaffold-wizard': patch
'create-zhin-app': patch
---

统一单文件和约定目录的能力写法：两处用同一个函数。单文件 `plugin.ts` 里 `command('hello', fn, opts)`；挪到 `commands/hello/index.ts` 时去掉名字并默认导出 `export default command(fn, opts)`。`handler`、`middleware`、`component`、`schedule` 同理。

- `plugin.ts` 同时 `export default definePlugin(...)` 时，顶层 `command('hello', ...)` 和带能力品牌的命名导出现在也会注册（以前会被静默忽略）；同一个定义在 `setup` 里再 `addCommand` 一次不会重复注册，同名不同定义会启动报错。
- `command(fn, opts)`、`middleware(fn, opts)` 新增不带名字的形式；`defineCommand(execute, options)` 同步支持。
- `command.withConfig<Config>()` 等与 `defineX.withConfig` 相同；`zhin.js/command`、`/handler`、`/middleware`、`/schedule` 子路径也导出短名。文档、示例和 `zhin new` / `zhin create` 模板统一改用短名，`defineX` / `addX` 留作底层 API。
- `zhin.js/handler` 的 `defineHandler` 支持 `(event, handle)` 简写。
- 入口的命名导出也能声明已挂载 Feature 的其他能力（如 `defineAgentTool`）。
- 行为变更：`plugin.ts` 有 `export default definePlugin` 时，只为复用或测试而导出的能力定义会按导出名注册；请改为不导出或放到别的模块。

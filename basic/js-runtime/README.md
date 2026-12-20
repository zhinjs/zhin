# @zhin.js/js-runtime

Zhin.js 适配 JavaScript 运行时的唯一位置（Node.js、Bun）。其他包通过 `currentRuntime()` 拿到运行时画像，不再自己判断 `globalThis.Bun`、`process.versions.*`、`process.execPath` 或 Node 专有的模块 API；`pnpm check:runtime-branches` 检查这一点。

```ts
import { currentRuntime } from '@zhin.js/js-runtime';

const runtime = currentRuntime();
runtime.assertSupported('zhin start');            // Node >=22.19.0 / Bun >=1.5.0
runtime.installModuleHooks(hooks);                // Node registerHooks / register，Bun.plugin
runtime.childCommand({ entry, args });            // 子进程命令
runtime.stripTypeScriptTypes(source);             // 按运行时自己的方式剥离类型，语法错误时抛出
```

| 能力 | Node.js | Bun |
|---|---|---|
| 模块钩子 | `module.registerHooks()`（缺失时 `module.register()`） | `Bun.plugin()`：带版本号的模块改写本地 import，包名 import 追加已发布的版本号 |
| 子进程 | `process.execPath` + Node 参数 | `process.execPath`，丢弃 Node 专有参数 |
| 剥离类型 | `module.stripTypeScriptTypes` | `Bun.Transpiler` |
| 版本要求 | `>=22.19.0` | `>=1.5.0`（首个带 `node:sqlite` 的版本） |

新增运行时（如 Deno）时在 `src/adapters/` 加一个适配器，并在 `detectRuntime()` 里识别它。

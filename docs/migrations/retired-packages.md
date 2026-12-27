---
title: 升级：已并入或停更的包
description: 已并入其他包、改名或已删除的 @zhin.js 包与已删除的子路径、各自的替代 import 与操作；zhin doctor 与 zhin migrate 如何提示它们
---

# 升级：已并入或停更的包

下面这些 `@zhin.js` 包已经并入其他包、改名或被删除，不再发布新版本。它们在 registry 上的最后版本仍依赖旧的 Zhin 包（例如 `@zhin.js/config-yaml@1.1.0` 会拖进 `@zhin.js/runtime@1.1.0`、`@zhin.js/plugin-runtime@1.1.9`），项目只要还直接依赖其中一个，`node_modules` 里就会多出一份 Zhin 包，「Zhin 包单实例」检查随之报重复。用 `pnpm.overrides` 把版本压住只是掩盖：改写 import、删除这个依赖才是正解。

| 包 | 现状 | 替代 import 或替代包 | 操作 |
| --- | --- | --- | --- |
| `@zhin.js/adapter-onebot-events` | 并入 `@zhin.js/adapter` | `@zhin.js/adapter/onebot` | 改写 import，依赖改成 `@zhin.js/adapter` |
| `@zhin.js/adapter-process` | 改名为 `@zhin.js/adapter-sandbox` | `@zhin.js/adapter-sandbox` | 改依赖、按它的文档调整插件配置后删除旧依赖 |
| `@zhin.js/agent-feature` | 并入 `@zhin.js/agent` | `@zhin.js/agent/feature/agent`；`zhin.features` 里改写成 `{ package: '@zhin.js/agent', feature: 'agent' }`（插件加 `optional: true`，`@zhin.js/agent` 写成可选 peer） | 改写 import 与清单后删除依赖 |
| `@zhin.js/ai-provider` | 并入 `@zhin.js/ai` | `@zhin.js/ai/provider` | 改写 import 后删除依赖 |
| `@zhin.js/config-file` | 并入 `@zhin.js/runtime` | `@zhin.js/runtime`（或 `@zhin.js/runtime/config-file`）：`YamlConfigDocument`、`JsonConfigDocument`、`createConfigDocument` | 改写 import 后删除依赖 |
| `@zhin.js/config-yaml` | 停更，并入 `@zhin.js/runtime` | `import { YamlConfigDocument } from '@zhin.js/runtime'`；`YamlConfigDocumentError` 改名为 `ConfigFileDocumentError`，`ConfigDocumentParseError`、`ConfigDocumentConflictError` 改为继承 `ConfigFileDocumentError`（`ConfigDocumentParseError` 的构造参数多了 `format`） | 改写 import 与 `instanceof` 判断后删除依赖 |
| `@zhin.js/console-app` | 已删除（Console 前端已移出本仓库） | 无：`zhin start` 自动装配 Console | 删除依赖 |
| `@zhin.js/console-contract` | 并入 `@zhin.js/console` | `@zhin.js/console/plugin` | 改写 import，依赖改成 `@zhin.js/console` |
| `@zhin.js/console-core` | 改名为 `@zhin.js/pagemanager` | `@zhin.js/pagemanager`；浏览器端的 `loadConsoleEntries`、`apiFetch` 等在 `@zhin.js/client` | 改依赖后删除旧依赖 |
| `@zhin.js/console-protocol` | 并入 `@zhin.js/console`（主入口） | `@zhin.js/console`，导出不变 | 改写 import 后删除依赖 |
| `@zhin.js/console-types` | 并入 `@zhin.js/console` | `@zhin.js/console/entries`（导出名以它的当前版本为准） | 改写 import 后删除依赖 |
| `@zhin.js/console-ui` | 改名为 `@zhin.js/ui` | `@zhin.js/ui`，子路径（`/cn`、`/styles.css` 等）照旧；插件的 `peerDependencies` 一起改 | 改写 import 后删除依赖 |
| `@zhin.js/contract` | 并入 `@zhin.js/console` | `@zhin.js/console/entries`；`SIDE_EVENT_*`、`INBOX_RPC`、`ENDPOINT_RPC` 改从 `@zhin.js/console` 导入 | 改写 import，依赖改成 `@zhin.js/console` |
| `@zhin.js/dependency` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/devteam` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/feature-kit` | 并入 `@zhin.js/kernel` | `@zhin.js/kernel`（`declare module` 也改成它） | 改写 import 后删除依赖 |
| `@zhin.js/game-kit` | 并入 `@zhin.js/plugin-game-hub` | `@zhin.js/plugin-game-hub/kit`；`zhin.features` 里改写成 `{ "package": "@zhin.js/plugin-game-hub", "feature": "game" }` | 改写 import 与清单，依赖改成 `@zhin.js/plugin-game-hub`。`zhin.js` 和所有游戏插件要一起升级；新版游戏与仍用旧包的游戏同时启用会报 `Conflicting Feature provider: zhin.game` |
| `@zhin.js/game-shared` | 并入 `@zhin.js/plugin-game-hub` | `@zhin.js/plugin-game-hub/kit`（按它的当前导出改写） | 改写 import，依赖改成 `@zhin.js/plugin-game-hub` |
| `@zhin.js/hmr` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/host-http` | 改名为 `@zhin.js/http` | `@zhin.js/http`，`/node`、`/bridge` 子路径照旧（`declare module` 也改成它） | 改写 import 后删除依赖 |
| `@zhin.js/host-http-contract` | 并入 `@zhin.js/http` | `@zhin.js/http/contract` | 改写 import，依赖改成 `@zhin.js/http` |
| `@zhin.js/host-api` | 已删除 | 无：`zhin start` 自动装配 Console 与 HTTP Host | 删除依赖及其插件配置 |
| `@zhin.js/host-router` | 已删除 | 无：HTTP 服务由 `zhin start` 装配的 `@zhin.js/http` 提供 | 删除依赖及其插件配置 |
| `@zhin.js/html-renderer` | 并入 `@zhin.js/components` | `@zhin.js/components/html`；渲染引擎 `@pixel.js/shotium` 改为可选 peer | 依赖改成 `@zhin.js/components` 与 `@pixel.js/shotium`，改写 import；不装引擎时 HTML 消息降级为文字 |
| `@zhin.js/http-host` | 已删除（拆进 `@zhin.js/host-router` 与 `@zhin.js/host-api`，两者也已删除） | 无：HTTP 服务由 `zhin start` 装配的 `@zhin.js/http` 提供 | 删除依赖 |
| `@zhin.js/im-contract` | 改名为 `@zhin.js/im` | `@zhin.js/im`，`/interaction` 子路径照旧（`declare module` 也改成它） | 改写 import 后删除依赖 |
| `@zhin.js/interaction` | 并入 `@zhin.js/im` | `@zhin.js/im/interaction` | 改写 import 后删除依赖 |
| `@zhin.js/isolate` | 并入 `@zhin.js/runtime` | `@zhin.js/runtime/isolate` | 改写 import 后删除依赖 |
| `@zhin.js/layout` | 并入 `@zhin.js/console` | `@zhin.js/console/feature/layout`；`zhin.features` 里改写成 `{ package: '@zhin.js/console', feature: 'layout' }` | 改写 import 与清单后删除依赖，改为依赖 `@zhin.js/console` |
| `@zhin.js/mcp-feature` | 并入 `@zhin.js/agent` | `@zhin.js/agent/feature/mcp`；`zhin.features` 里改写成 `{ package: '@zhin.js/agent', feature: 'mcp' }`（插件加 `optional: true`，`@zhin.js/agent` 写成可选 peer） | 改写 import 与清单后删除依赖 |
| `@zhin.js/page` | 并入 `@zhin.js/console` | 页面模块的 `definePage` 等从 `@zhin.js/console/plugin` 导入（Provider 内部 API 在仅限 Node 的 `@zhin.js/console/feature/page`）；`zhin.features` 里改写成 `{ package: '@zhin.js/console', feature: 'page' }` | 改写 import 与清单后删除依赖，改为依赖 `@zhin.js/console` |
| `@zhin.js/plugin-github-notify` | 改为 GitHub 适配器 | `@zhin.js/adapter-github`（Webhook 通知是它的一部分） | 改依赖、按它的文档配置后删除旧依赖 |
| `@zhin.js/plugin-html-renderer` | 已删除 | `@zhin.js/components/html` | 依赖改成 `@zhin.js/components` 与 `@pixel.js/shotium` 后删除旧依赖及其插件配置 |
| `@zhin.js/plugin-runtime` | 并入 `@zhin.js/kernel` | `@zhin.js/kernel`，`@zhin.js/plugin-runtime/js-runtime` 改成 `@zhin.js/kernel/js-runtime`（`declare module` 也改成它） | 改写 import 后删除依赖 |
| `@zhin.js/plugin-test-kit` | 改名为 `@zhin.js/testing` | `@zhin.js/testing`（API 与 `PluginTestKit` 不变） | 改写 import 后删除依赖 |
| `@zhin.js/plugin-voice` | 已删除 | `@zhin.js/speech`，配置键 `voice:` 改为 `speech:` | 改依赖与配置后删除旧依赖 |
| `@zhin.js/prompt-section` | 并入 `@zhin.js/agent` | `@zhin.js/agent/feature/prompt-section`；`zhin.features` 里改写成 `{ package: '@zhin.js/agent', feature: 'prompt-section' }`（插件加 `optional: true`，`@zhin.js/agent` 写成可选 peer） | 改写 import 与清单后删除依赖 |
| `@zhin.js/queue-runtime` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/satori` | 已删除 | 栅格渲染统一由 `@zhin.js/components/html` 提供 | 改用 `@zhin.js/components` 与 `@pixel.js/shotium` 后删除依赖 |
| `@zhin.js/scaffold-wizard` | 并入 `create-zhin-app` | `create-zhin-app/wizard` | 改写 import，依赖改成 `create-zhin-app`；`pnpm-workspace.yaml` 用 `@zhin.js/*` 豁免发布冷却的，再加上 `create-zhin-app` |
| `@zhin.js/schedule-feature` | 并入 `@zhin.js/core` | `@zhin.js/core/feature/schedule`；`zhin.features` 里改写成 `{ package: '@zhin.js/core', feature: 'schedule' }`（或省略 `features`，由 `schedules/` 推断） | 改写 import 与清单后删除依赖 |
| `@zhin.js/sensitive-filter` | 已删除 | `@zhin.js/plugin-content-moderation` | 改依赖并配置后删除旧依赖及其插件配置 |
| `@zhin.js/storage-port` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/tailwind` | 并入 `@zhin.js/components` | `@zhin.js/components/tailwind` | 改写 import，依赖改成 `@zhin.js/components` |
| `@zhin.js/types` | 已停更 | 无直接替代 | 确认不再使用后删除依赖 |
| `@zhin.js/workroom` | 已删除 | 无：多 Bot 共享的群或频道改在 `ai.venues` 声明，协作范围写在 `agents/<name>/agent.json` 的 `collaboration` | 删除依赖 |

「无直接替代」表示仓库历史里找不到接手它的包：这些条目只提示删除依赖，不推荐替代路径。

插件页面（`pages/**/*.tsx`）的源码要先改成从 `@zhin.js/ui`、`@zhin.js/console/plugin` 导入，才能用新版 `@zhin.js/pagemanager` 构建；远程 Console（console.zhin.dev）在两个模块名下都登记了组件库，新旧页面都能加载。

`@zhin.js/console` 的 3.0.x 及更早版本是早期的 Console 服务插件，已经删除；从 3.1.0 起这个包名发布的是 Console 契约（原 `@zhin.js/console-protocol`、`@zhin.js/console-contract`、`@zhin.js/contract`）。项目配置里如果还把 `@zhin.js/console` 当插件加载，删掉那一项即可。

`@zhin.js/http` 的 1.0.x 版本是早期的 HTTP 服务插件，已经删除；从 1.9.0 起这个包名发布的是 HTTP Host（原 `@zhin.js/host-http`）。项目配置里如果还把 `@zhin.js/http` 当插件加载，删掉那一项即可。

## 已删除的子路径

包本身仍在发布，但下面的子路径导出已经删除，import 它们会在安装或运行时失败：

| 子路径 | 改用 | 说明 |
| --- | --- | --- |
| `@zhin.js/agent/tools` | `@zhin.js/tool` | `defineAgentTool` 改从 `@zhin.js/tool` 导入，工具放在 `tools/<name>/index.ts`；`toolApprovalAlways` / `toolApprovalOnce` / `toolApprovalNever` 改成 `defineAgentTool` 的 `requiresApproval` 的 `'always'`、`'once'` 或 `'never'` |

## 工具怎么提示

- `zhin doctor` 的「已停更的 Zhin 包」检查根目录和每个 pnpm 工作区成员的 `package.json`（`dependencies`、`devDependencies`、`optionalDependencies`、`peerDependencies`），每条写明在哪个文件、改用什么、删除哪个依赖，级别是警告；项目源码 import 了上面已删除的子路径（或没有声明却 import 了停更包）时也给出警告，列出前 5 处的文件与行号。
- 「Zhin 包单实例」报重复时，先沿依赖链指出是哪个直接依赖拖进了旧版本（这份旧版本同时被某个工作区成员直接依赖时也照样指出）；那个依赖在上表里时，直接给出上表的改法，同一个停更包拖进多份旧版本时只给一条；`pnpm.overrides` 只作为最后一条建议。
- `zhin migrate` 不升级上表的包，并在「已停更的 Zhin 包」一步列出声明它们的 `package.json` 与项目源码里要改写的 import（文件与行号，含已删除的子路径；注释里和其他字符串里的写法不算）。停更包只导出包根时，带子路径的 import（如 `@zhin.js/isolate/x`）只给出操作，不给替代路径。旧脚手架（`create-zhin-app` 1.3.19 及更早）写进每个项目的 `@zhin.js/console-contract`、`@zhin.js/page`、`@zhin.js/layout` 由它自动改完（import、`zhin.features` 和依赖）；其余的包它不改写源码、也不删除依赖：停更包导出的内容不一定全部搬进了替代包，需要你确认后手动修改，改完之前结尾显示「迁移未完成」、退出码为 1。
- 没有运行 `zhin migrate`、只用 `pnpm update` 更新的旧脚手架项目也能启动：运行时把 `zhin.features` 里的 `@zhin.js/page`、`@zhin.js/layout` 当作 `@zhin.js/console` 的对应能力，页面仍可从 `@zhin.js/console-contract` 或 `@zhin.js/page` 导入 `definePage`。建议仍运行一次 `zhin migrate`。

## 改法示例

```ts
// 之前
import { YamlConfigDocument } from '@zhin.js/config-yaml';
// 之后
import { YamlConfigDocument } from '@zhin.js/runtime';
```

```bash
pnpm remove @zhin.js/config-yaml
# 删除为它加的 pnpm.overrides 后
pnpm install
zhin doctor   # 「Zhin 包单实例」应显示通过
```

另见 [CLI：doctor](../cli/index.md#doctor-环境诊断) 与 [CLI：migrate](../cli/index.md#migrate)。

# @zhin.js/plugin-game-hub

Plugin Runtime 游戏大厅：聚合展示当前 generation 已注册的小游戏插件（`GameIndex` 投影）、个人战绩与排行榜。

## 能力

- **聊天命令**：
  - `games [action]`：列出已加载的小游戏插件及快捷开局提示。
  - `战绩`：查询当前用户在各小游戏中的胜负与积分统计。
  - `排行 [游戏名]`：查看指定小游戏的积分排行榜。
- **AI Skill 与 Tool**：
  - `skills/game-hub/SKILL.md`：按需激活的游戏大厅技能。
  - `skills/game-hub/tools/game_catalog/index.ts`（`game_catalog`，`readOnly: true`）：查询已注册小游戏目录（ID、名称、别名、人数范围、简介与开局指令），支持按名称或别名过滤。
- **Console 页面**：
  - `pages/index/index.ts`（权限 `game-hub:read`）：通过 `pluginConsoleRpcToken`（`createGameHubConsoleRpc`）展示游戏目录（人数、开局指令）、积分排行榜与玩家战绩。

## 游戏工具包

写游戏插件用的公共工具在 `@zhin.js/plugin-game-hub/kit`（原 `@zhin.js/game-kit`）：棋盘与按钮键盘、版本化会话、战绩和 `defineGamePlugin`。游戏包依赖本包只会用到工具包，不会启用大厅插件；要用大厅命令，仍需把 `@zhin.js/plugin-game-hub` 写进项目的插件列表。用法见 [src/kit/README.md](./src/kit/README.md)。

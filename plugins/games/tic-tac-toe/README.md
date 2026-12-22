# @zhin.js/plugin-tic-tac-toe

跨平台井字棋插件，基于 Zhin.js **interactive 消息段**（按钮）与文本降级（1–9 落子）。

## 安装

```yaml
configVersion: 2
plugins:
  tic-tac-toe: "@zhin.js/plugin-tic-tac-toe"
database:
  dialect: sqlite
  filename: ./data/zhin.db
```

## 命令

| 命令 | 说明 |
|------|------|
| `ttt` | 帮助与频道状态 |
| `ttt join` | 群聊排队，满 2 人开局 |
| `ttt leave` | 离开排队 |
| `ttt bot` | 人机对战 |
| `ttt quit` | 认输 |
| `ttt spectate` | 观战订阅 |

表中命令不带指令前缀，适配器配置了 `commandPrefix`（如 `/`）时要带上：`/ttt bot`。中文名 `井字棋` 同样可用（`井字棋 人机`）。

## 交互

- **原生按钮**：适配器能力画像声明 `messaging.segments.interactive: 'native'` 的会话直接用 3×3 按钮当棋盘，不再附字符棋盘
- **文本降级**：其余会话附字符棋盘，回复 `1`–`9` 落子（与按钮 `fallback.map` 一致）

## 开发

```bash
pnpm --filter @zhin.js/plugin-tic-tac-toe build
pnpm vitest run plugins/games/tic-tac-toe/tests
```

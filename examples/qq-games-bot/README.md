# qq-games-bot

面向 **QQ 公域群** 的游戏机器人示例：游戏大厅 + 9 款游戏 + 签到统计，**默认关闭 AI**。

其中地牢远征支持 1-4 人组队、三层持久化冒险、并发保护和确定性恢复，
用于长时间实机稳定性验证。

主配置 `plugins` 映射声明 QQ Adapter、Group Suite、Game Hub 与全部游戏子插件；
`zhin.config.yml` 用顶层同名实例块提供各自业务配置。运行入口统一为
`zhin start`（管理网关监管实例；`pnpm dev` / `pnpm start` 为前台运行），不依赖 legacy host-router/host-api。

## 快速开始

```bash
# 仓库根目录
pnpm install
pnpm --filter @zhin.js/plugin-game-hub build
pnpm --filter @zhin.js/adapter-qq build

cd examples/qq-games-bot
# 维护者内部：可从 test-bot（维护者厨房水槽）复制 QQ 凭据（endpoint 名称同为 zhin）
cp ../test-bot/.env .env   # 或只复制 HTTP_TOKEN / QQ_APPID / QQ_SECRET；其他用户请按 .env.example 自行填写

pnpm install
pnpm dev
```

第一次连接 Console 时用 `.env` 中的 `HTTP_TOKEN`（初始化令牌）完成初始化向导、创建所有者账号，之后用账号登录；也可以先运行 `pnpm exec zhin console init`。

## 命令

| 命令 | 说明 |
|------|------|
| `/游戏` | 游戏大厅（同群均可点按钮） |
| `/帮助` | 全部玩法与 QQ 群 @ 说明 |
| `/战绩` | 本群个人战绩 |
| `/排行 [游戏]` | 本群排行榜 |
| `签到` / `stats` | 群工具（group-suite） |

## 实机回归

见 [QQ-REGRESSION.md](./QQ-REGRESSION.md)。

## 正式上线

见 [LAUNCH.md](./LAUNCH.md)。

## 本地 7×24 守护

```bash
pnpm start        # zhin start --foreground --mode production --no-watch
# 或
pm2 start ecosystem.config.cjs
```

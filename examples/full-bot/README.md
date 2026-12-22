# full-bot（L4 全维度参考）

在 [`minimal-bot`](../minimal-bot/)（Stable）之上叠加 L4 能力：**Agent Harness 多 Agent 协作**、**语义记忆**、**MCP Agent Mesh**、**Sandbox + NapCat + KOOK** 三适配器。

维护者厨房水槽仍见 [`../test-bot`](../test-bot/)。

## 与 minimal-bot / test-bot

| 示例 | 定位 |
|------|------|
| minimal-bot | Stable 黄金路径（**仅 IM**，`ai.enabled: false`） |
| **full-bot** | L4 参考（**含 `@zhin.js/agent` + provider**），`pnpm check:l4` |
| test-bot | 厨房水槽，全平台/全插件；**勿复制到新项目** |

模型设置见 [模型服务与订阅账号](../../docs/ai/providers.md)。启动后在 Console 预览并显式导入示例的 `ai.plan.yml`；它声明了工具和流式能力，请核对本地模型确实支持。L4 契约测试：`examples/full-bot/tests/provider-gateway-contract.test.ts`。

## 依赖

本示例 `package.json` 已声明 `@zhin.js/agent`、`zod`、`ai` 与所用 `@ai-sdk/*`。从 minimal-bot 升级时请对照安装，或运行 `zhin doctor --upgrade-l4`。

## 可选多模态

`zhin.config.yml` 内含注释块 `speech:`、`htmlRenderer:`、`ai.multimodal.audio`。启用前安装 optional peer：

```bash
pnpm add @zhin.js/speech @zhin.js/components @pixel.js/shotium   # 按需
zhin doctor --fix
```

排查回合日志见 [Agent 深入 · 每轮用量日志](../../docs/ai/agent.md)；消息段渲染与 Adapter 媒体能力见 [消息流](../../docs/concepts/message-flow.md)。

## 快速开始

```bash
# 仓库根已 pnpm install && pnpm build
cd examples/full-bot
cp .env.example .env
pnpm dev
```

- Host 默认 `http://127.0.0.1:8069`
- Remote Console 连接该地址；第一次连接时用 `.env` 中的 `HTTP_TOKEN`（初始化令牌，未设置时为 `full-bot-dev-token`）完成初始化向导、创建所有者账号，之后用账号登录（或先在本目录运行 `pnpm exec zhin console init` 创建所有者）
- NapCat/KOOK：见 [ACCEPTANCE.md](./ACCEPTANCE.md) 可选实机段

## L4 配置要点

- 多 Agent 协作走 Agent Harness（ADR 0048）：协作邮件与黑板写入记入 append-only 的 Engagement Journal
- `ai.memory.semantic.enabled: true`（`autoConsolidate: false`，由 skill 触发）
- Runtime Host 按配置动态加载 `@zhin.js/a2a` / `@zhin.js/mcp`，统一 Bearer 鉴权
- `package.json#zhin` 声明三 Adapter 子插件及 Command/Component/Skill/Tool/Page Feature
- `pages/index/index.ts`、`pages/workroom/index.ts` 与 `pages/agent-trace/index.ts` 提供纯 `.ts` 声明式 Console Blueprint 页面（配合 `plugin.ts` 的 `definePluginConsoleRpc` 暴露 `status`、`workroom-summary`、`trace-summary` 等），由轻量 TypeScript Client Builder 零打包直出，不依赖 Vite 或 React 源码

详见 [`zhin.config.yml`](./zhin.config.yml) 与 [`ACCEPTANCE.md`](./ACCEPTANCE.md)。

## 记忆分层

- **纲领**：[`data/memory/global/MEMORY.md`](./data/memory/global/MEMORY.md)
- **可检索事实**：`memory_entries` 表 + `memory_search` / `memory_upsert`
- **提炼 skill**：[`skills/memory-consolidate/SKILL.md`](./skills/memory-consolidate/SKILL.md)

## 文档

- [A2A Host（Agent Card 与跨进程 Mailbox）](../../packages/host/a2a/README.md)
- [学习路径](../../docs/paths/index.md)

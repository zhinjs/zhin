---
"@zhin.js/core": patch
"create-zhin-app": patch
"@zhin.js/console-contract": patch
---

**文档**（#1250 `send-chain-docs-stale-names`）：发送链改用现行名字描述——`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`，不再写已不存在的 `Adapter.sendMessage` → `renderSendMessage` → `before.sendMessage`（core README、项目模板 Skill）。

---
"@zhin.js/agent": patch
"@zhin.js/core": patch
"@zhin.js/runtime": patch
---

`ai.access` 覆盖所有聊天入口，并收紧各角色的默认权限。升级前请检查这段配置：

- `whitelist` 按 `users` 或 `groups` 命中任一放行，`closed` 对所有人关闭（主人也不例外，用白名单时请把自己的 id 写进 `users`）。私聊、@、插话、直播间和群事件唤醒都遵守；被拒绝的私聊回复 `denyMessage`，群里不回复。`mode` 写错时按 `closed` 处理并在启动日志提示。
- AI 读取项目配置文件需要全局主人的权限。
- 修改机器人资料需要 zhin 聊天角色；没有角色的成员直接被拒绝，不再弹审批。

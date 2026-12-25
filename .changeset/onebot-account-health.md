---
"@zhin.js/adapter": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
---

fix(adapter): QQ 被踢下线、access_token 不对时，账号会变成离线并写明原因（账号卡片、待处理、告警、`zhin status`、日志），重新登录后自动恢复；access_token 可以直接在网页上改；刚装好的适配器（`napcat: {}`）不再带一个坏账号

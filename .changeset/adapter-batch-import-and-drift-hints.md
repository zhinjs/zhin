---
"@zhin.js/client": patch
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-douyin-live": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-wecom": patch
---

修复适配器页面批量导入账号和配置差异提醒：

- 从 `zhin.config.yml` 一次导入多个账号时，不再从第二个账号起报「账号清单已变化」或「运行代次已变化」。中途失败时，页面会写明哪些账号已经导入、在哪个账号失败；批量导入期间页面不会自动刷新。
- Discord、KOOK、OneBot 12：账号从配置文件里删掉后，现在会计入差异提醒。
- Email、LINE、Slack 的指引卡片不再把在控制台添加的账号算成差异。
- Telegram：唯一的差异是账号从配置文件里删掉时，指引卡片不再说「保持一致」；还没有任何已保存账号、配置文件里却有账号时，页面会提示并提供导入按钮。

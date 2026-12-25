---
"@zhin.js/agent": patch
"@zhin.js/database": patch
"@zhin.js/plugin-answers": patch
"@zhin.js/plugin-bilibili": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-earthquake": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-lottery": patch
"@zhin.js/plugin-nettools": patch
"@zhin.js/plugin-reminder": patch
"@zhin.js/plugin-repeater": patch
"@zhin.js/plugin-roulette": patch
"zhin.js": patch
---

修正 README 里照着做会出错的说明：平台群主、管理员要先被授予 zhin 聊天角色；手动安装 AI 要声明 `@zhin.js/tool`；功能覆盖存在项目数据库里，不再写进配置文件的 `overrides`；示例配置改为 `configVersion: 2`；数据库列类型改为实际支持的名称。

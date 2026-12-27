---
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-sandbox": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-weixin-ilink": patch
---

修复适配器页面几处显示和行为错误：飞书、企业微信账号表单的高级选项折叠栏显示标题；Slack 账号启动失败时，卡片显示实际原因；Telegram 替换一个已启用但启动失败的账号后，会自动启动新账号；Console 语言既不是中文也不是英文时，B 站直播、钉钉、Milky、QQ、Satori、微信公众号、微信 iLink 页面显示中文，不再报错。

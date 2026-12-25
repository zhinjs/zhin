---
"@zhin.js/client": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-qq": patch
---

fix(console): 回调地址用机器人自己的地址，不再用 Console 网站的域名；NapCat、OneBot、Milky、Satori 账号页状态自动刷新，反向连接写明正在等对方连过来，常见连接错误改成中文

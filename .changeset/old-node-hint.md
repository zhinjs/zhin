---
'create-zhin-app': patch
'@zhin.js/cli': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-slack': patch
---

Node.js 低于 22.19.0 时，`npm create zhin-app` 和 `zhin` 命令直接提示需要升级，不再报依赖的语法错误或 `bad option: --experimental-strip-types`。

NapCat 适配器的 README 不再链接已下线的 NapCat 文档站。Slack 适配器的 README 补上 SDK 升级后的代理说明（只支持 Node.js）。

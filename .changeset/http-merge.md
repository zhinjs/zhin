---
"@zhin.js/http": minor
"@zhin.js/cli": patch
"@zhin.js/client": patch
"@zhin.js/pagemanager": patch
"@zhin.js/a2a": patch
"@zhin.js/gateway": patch
"@zhin.js/mcp": patch
"@zhin.js/kernel": patch
"zhin.js": patch
"@zhin.js/scaffold-wizard": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-icqq": patch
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
"@zhin.js/plugin-calendar": patch
---

`@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.

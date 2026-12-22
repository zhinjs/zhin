---
'@zhin.js/console': minor
'@zhin.js/acp': patch
'@zhin.js/adapter-bilibili': patch
'@zhin.js/adapter-bilibili-live': patch
'@zhin.js/adapter-dingtalk': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-douyin-live': patch
'@zhin.js/adapter-email': patch
'@zhin.js/adapter-github': patch
'@zhin.js/adapter-icqq': patch
'@zhin.js/adapter-ipad-wechat': patch
'@zhin.js/adapter-juejin': patch
'@zhin.js/adapter-kook': patch
'@zhin.js/adapter-lark': patch
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-milky': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-onebot11': patch
'@zhin.js/adapter-onebot12': patch
'@zhin.js/adapter-qq': patch
'@zhin.js/adapter-sandbox': patch
'@zhin.js/adapter-satori': patch
'@zhin.js/adapter-slack': patch
'@zhin.js/adapter-telegram': patch
'@zhin.js/adapter-wechat-mp': patch
'@zhin.js/adapter-wecom': patch
'@zhin.js/adapter-weixin-ilink': patch
'@zhin.js/gateway': patch
'@zhin.js/pagemanager': patch
'@zhin.js/plugin-bilibili': patch
'@zhin.js/plugin-calendar': patch
'@zhin.js/plugin-content-moderation': patch
'@zhin.js/plugin-earthquake': patch
'@zhin.js/plugin-game-hub': patch
'@zhin.js/plugin-group-suite': patch
'@zhin.js/plugin-ledger': patch
'@zhin.js/plugin-lottery': patch
'@zhin.js/plugin-music': patch
'@zhin.js/plugin-qrcode': patch
'@zhin.js/plugin-reminder': patch
'@zhin.js/plugin-rss': patch
'@zhin.js/plugin-short-url': patch
'@zhin.js/process-monitor': patch
'@zhin.js/runtime': patch
'create-zhin-app': patch
---

`@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

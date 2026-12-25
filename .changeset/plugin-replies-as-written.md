---
"@zhin.js/acp": patch
"@zhin.js/adapter-bilibili": patch
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-douyin-live": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/adapter-juejin": patch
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
"@zhin.js/agent": patch
"@zhin.js/cli": patch
"@zhin.js/command": patch
"@zhin.js/component": patch
"@zhin.js/core": patch
"@zhin.js/kernel": patch
"@zhin.js/plugin-60s": patch
"@zhin.js/plugin-answers": patch
"@zhin.js/plugin-bilibili": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-code-runner": patch
"@zhin.js/plugin-content-moderation": patch
"@zhin.js/plugin-earthquake": patch
"@zhin.js/plugin-game-hub": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-ledger": patch
"@zhin.js/plugin-link-poster": patch
"@zhin.js/plugin-lottery": patch
"@zhin.js/plugin-music": patch
"@zhin.js/plugin-nettools": patch
"@zhin.js/plugin-qrcode": patch
"@zhin.js/plugin-reminder": patch
"@zhin.js/plugin-repeater": patch
"@zhin.js/plugin-rss": patch
"@zhin.js/plugin-short-url": patch
"@zhin.js/process-monitor": patch
"@zhin.js/runtime": patch
"@zhin.js/service-activity-feedback": patch
"@zhin.js/service-typesafe": patch
"@zhin.js/testing": patch
"create-zhin-app": patch
"zhin.js": patch
---

官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

- `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
- 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
- 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
- 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
- 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

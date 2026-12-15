---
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
---

Fix onboarding workbenches, secret metadata, error diagnostics, and schema decoupling across official adapters:

- **Slack**: decouple `endpoints` in `schema.json` and add conditional `socketMode` credential requirements; preserve real Slack `PlatformError` auth/API codes in `socket-error.ts` without leaking raw URLs/tokens; fix migration-on-add auto-start, auto-start on `endpoint-replace`, blank secret reuse on edit/replace, automatic polling for settling accounts, and mode-specific field visibility/submission.
- **Weixin-iLink**: allow empty `botToken` in `WeixinAccountForm` so accounts can be created and authenticated via QR-code login.
- **WeCom**: mark `agentSecret`, `token`, and `encodingAESKey` (but not `corpId`) as `secret: true`, and allow leaving unchanged saved secrets blank on replace without blanking `corpId`.
- **DingTalk**: pass `instanceId` from `endpoint-add` result when auto-starting newly added accounts.
- **Telegram**: omit residual `webhook.*` fields in Polling mode and allow leaving `token` blank on edit/replace.
- **Discord / Lark / OneBot 11 / OneBot 12**: mark true secret fields with `secret: true` in `console-spec.ts`.
- **All official adapters**: remove top-level `required: ["endpoints"]` and `endpoints.minItems: 1` from `schema.json` so global plugin config can be saved when accounts are managed in SQLite.

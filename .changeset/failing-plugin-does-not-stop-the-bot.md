---
"@zhin.js/runtime": patch
"@zhin.js/http": patch
"@zhin.js/gateway": patch
"@zhin.js/console": patch
"zhin.js": patch
"@zhin.js/agent": patch
"@zhin.js/cli": patch
"@zhin.js/plugin-content-moderation": patch
---

feat: a plugin that fails to start no longer keeps the whole bot down (ADR 0072): the bot starts without it, and `zhin status`, the Console, the health endpoint and alerts name the plugin and the error. Plugins the bot must not run without declare `zhin.required: true` in `package.json` (content moderation does), or are listed in `required_plugins`; when one of them fails, the start fails as before. Installs, updates and enables that break a plugin are still rolled back

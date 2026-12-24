---
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-lark": patch
---

chore(deps): upgrade @slack/web-api to 8, @slack/socket-mode to 3 and the Lark adapter's Undici to 8; Slack's loopback proxies now run on Undici dispatchers and refuse to start on runtimes that would bypass them

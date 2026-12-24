---
"@zhin.js/adapter-slack": patch
---

chore(deps): upgrade @slack/web-api to 8 and @slack/socket-mode to 3; Slack's loopback proxies now run on Undici dispatchers and refuse to start on runtimes that would bypass them

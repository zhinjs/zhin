---
'@zhin.js/gateway': patch
'@zhin.js/host-http': patch
'zhin.js': patch
'@zhin.js/cli': patch
'@zhin.js/runtime': patch
---

Add `gateway.alerts`: the gateway notifies the person who runs a deployment when the instance crashes (recovered, stuck in `crashed`, or not back within `downAfter`), when a bot account stays offline, when `gateway.memoryAlert` fires, and when things recover. Channels: webhooks sent by the gateway itself (generic JSON, WeCom, DingTalk, Feishu, ServerChan, Bark, Slack, Discord) and `type: bot` channels sent by another account of the running instance through the outbound send chain. The instance reports account state to the gateway over the control channel (`endpoints`) and answers `alert.send`. `zhin alert test` sends a test notification to every channel.

---
"@zhin.js/plugin-runtime": patch
"@zhin.js/core": patch
"zhin.js": patch
"@zhin.js/host-http": patch
"@zhin.js/console-protocol": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-onebot-events": patch
---

Console 聊天能看到消息回应：Host 把 `message.reaction_changed` 记进新表 `unified_inbox_reaction` 并推送 `message.reaction` 事件，`inbox.messages` 每条消息带上当前回应（表情、人数、谁回应的）；Console 里自己的回应在成功后立即记下。ICQQ 群表情回应只给 seq，现在会换成完整 message_id（缓存，查不到再拉一条群历史），并修正回应通知的去重键。表情回应通知的去重键带上消息、表情和加/取消，同一人的不同回应不再被会话日志当重复丢掉；ICQQ 回应按到达时刻打时间、按到达顺序发出。

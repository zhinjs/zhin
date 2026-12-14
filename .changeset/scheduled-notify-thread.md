---
"@zhin.js/agent": patch
---

Scheduled job notifications now keep the saved thread: a job created inside a thread/topic (`notify.target.threadId`) is delivered back into that thread instead of the parent conversation. `ProactiveSendContext` gains an optional `threadId`, which the runtime proactive outbound passes as `conversation.threadId`.

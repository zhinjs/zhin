---
"@zhin.js/core": patch
---

修复 Agent 主动消息（定时任务、ask_user 等）带媒体或元素时被发成「[object Object]」：`endpoints.send` 现在原样放行 untrusted 包装、单个 Segment、ComponentCall 和 JSX，只把其余原始值转成字符串。

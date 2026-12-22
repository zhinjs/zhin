---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Send fewer uncached prompt tokens per turn: the command prefix, workspace and memory paths move from the per-turn context to the session part of the system prompt, the redundant deferred-tool count is dropped, and the prompt-mode JSON instruction sits before the scene so every conversation shares it.

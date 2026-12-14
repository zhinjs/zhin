---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Strip leaked internal participant headers (`[id:...;user_id:...;]`, `[user_id:...;]`, `[quote id:...;user_id:...;]`) from outbound assistant replies across both non-streaming and progressive streaming delivery paths while preserving normal bracketed text and fenced code blocks.

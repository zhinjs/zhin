---
"@zhin.js/ai": patch
---

Self-heal poisoned persisted reasoning state (`invalid_thinking_signature`, stale Gemini `thoughtSignature`, or expired OpenAI Responses `item_reference` / `encrypted_content`) in `agentLoop`: classify HTTP 400 reasoning-state rejections with a secret-safe `invalidReasoningState` boolean flag, strip provider-opaque assistant state from history once, and retry cleanly instead of permanently bricking the session.

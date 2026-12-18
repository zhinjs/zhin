---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Prevent and self-heal invalid reasoning signatures across turns:
- Strip provider-opaque assistant state (`thinking`, `providerOptions`, `providerStateScope`) whenever history projections rewrite `assistant` content (`projectParticipantHeaders` / `prefixFirstText`, `projectAssistantHistoryPlainText`, `omitInlineBinaryInAssistantMessage`), preventing Anthropic `invalid_thinking_signature` HTTP 400 on Turn 2+ when structured JSON replies are unpacked or `[id:...]` headers are prepended.
- Self-heal any remaining poisoned persisted reasoning state (`invalid_thinking_signature`, stale Gemini `thoughtSignature`, or expired OpenAI Responses `item_reference` / `encrypted_content`) in `agentLoop`: classify HTTP 400 reasoning-state rejections with a secret-safe `invalidReasoningState` boolean flag, strip provider-opaque assistant state once, and retry cleanly.

---
"@zhin.js/ai": patch
---

Enforce content-integrity binding on `ProviderStateScope` and self-heal legacy invalid reasoning signatures:
- Bind `ProviderStateScope.contentDigest` (SHA-256 of non-thinking content) in `stampProviderState` and verify it in `projectProviderState`, so any downstream rewrite of an `assistant` message's content (structured JSON unpacking, participant header prepending, inline-binary omission, tool-argument trimming, etc.) automatically invalidates and strips provider-opaque reasoning state (`thinking`, `providerOptions`, `providerStateScope`) at one single boundary.
- Self-heal legacy/corrupted persisted reasoning state (`invalid_thinking_signature`, stale Gemini `thoughtSignature`, or expired OpenAI Responses `item_reference` / `encrypted_content`) in `agentLoop` via a secret-safe `invalidReasoningState` classification flag and one-shot sanitized retry.

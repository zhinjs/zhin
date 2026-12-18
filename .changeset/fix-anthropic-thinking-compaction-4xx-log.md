---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Harden `@zhin.js/ai` and `@zhin.js/agent` streaming, compaction, fallback, security, and turn lifecycle:
- Run proactive `transformContext` compaction only at turn boundaries (`iteration === 0`), schedule delegated post-turn background compaction after reply delivery, chunk oversized compaction summaries against the summary model's `contextWindow`, and strip stale provider-opaque assistant state (`thinking`, `providerOptions`, `providerStateScope`) on compaction.
- Isolate cross-model/provider reasoning state across Anthropic, Google Gemini, and OpenAI Responses encoders; harden Anthropic consecutive-assistant merge & leading-user invariants; decode HTTP 200 JSON / inline `{ error }` responses in `streamViaNativeLlm`; preserve fallback errors on `FirstResponseTimeoutError`; switch immediately on final timeout retry; detect Anthropic `context_limit` overflows; forward `AbortSignal` to Gemini explicit context cache calls; and log whitelisted `error_field`/`error_reason` diagnostics on 4xx `native_llm_stream_error`.
- Enforce Bash hard-deny security layers (`bash-command-safety`, `bash-sensitive-read`, `bash-file-permission`, `read-only` workspace) before `exec-policy` approval; race `tool.execute()` against `turn.signal` so hung tools cannot permanently wedge session lanes; and make `AmbientEngagement` timers cancelable/disposable so superseded messages and shutdown drain immediately.

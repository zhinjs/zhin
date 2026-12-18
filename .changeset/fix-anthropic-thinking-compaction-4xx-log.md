---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Run proactive `transformContext` compaction only at turn boundaries (`iteration === 0`) across all providers (eliminating mid-tool-loop summarization latency and signed-thinking conflicts), schedule best-effort post-turn background compaction in `@zhin.js/agent` after reply delivery so routine compaction does not block the next turn's first token, strip stale provider-opaque assistant state (`thinking`, `providerOptions`, `providerStateScope`) on compaction via one shared helper, isolate cross-model/provider reasoning replay across Anthropic/Gemini/OpenAI Responses encoders, harden Anthropic consecutive-assistant merge & leading-user wire invariants, and log whitelisted `error_field`/`error_reason` diagnostics on 4xx `native_llm_stream_error`.

---
"@zhin.js/ai": patch
---

Fix provider protocol HTTP 400 edge cases across Anthropic, OpenAI, and Gemini:
- Anthropic: inject built-in `tool_search_tool_bm25_20251119` when `defer_loading: true` tools are present, place `cache_control: { type: 'ephemeral' }` on the last non-deferred tool (both native driver and AI SDK bridge), guard MiniMax against Anthropic-only defer/beta fields, and avoid empty user text blocks.
- OpenAI Chat & Responses: only send `reasoning_effort` / `reasoning.effort` for reasoning-capable models.
- Google Gemini: only send default `thinkingConfig` for thinking-capable models.
- Diagnostics: include safe structured `error_type` and `error_code` tokens in `native_llm_stream_error` logs without exposing raw upstream error bodies.

---
"@zhin.js/ai": patch
---

Fix Anthropic API HTTP 400 when deferred tools (`deferLoading: true`) are present:
- Inject Anthropic's built-in `tool_search_tool_bm25_20251119` whenever any tool sets `defer_loading: true`.
- Place `cache_control: { type: 'ephemeral' }` on the last non-deferred tool instead of a `defer_loading: true` tool.
- Include the sanitized provider error message in `native_llm_stream_error` logs for easier 4xx diagnostics.

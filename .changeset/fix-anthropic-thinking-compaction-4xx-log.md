---
"@zhin.js/ai": patch
---

Defer proactive mid-tool-loop compaction when the active turn contains Anthropic signed `thinking` blocks (and strip stale thinking blocks + disable thinking if forced overflow compaction rewrites history), preventing HTTP 400 signature conflicts; also log whitelisted `error_field` and `error_reason` diagnostics on 4xx `native_llm_stream_error` without leaking raw error text.

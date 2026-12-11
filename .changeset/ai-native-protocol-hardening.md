---
"@zhin.js/ai": patch
---

Harden native 4-protocol LLM engine (OpenAI Chat/Responses, Anthropic, Gemini) and proxy compatibility:
- Sanitize Gemini tool/response schemas (strip empty `properties`, `$defs`/`$ref`, `title`, `default`, type non-string `const`), avoid `thinkingBudget: 0` on `gemini-2.5-pro`, preserve `functionResponse.id` and empty-text `thoughtSignature`.
- Align OpenAI reasoning models (`o1`/`o3`/`o4`/`gpt-5`/`gpt-6`) with `max_completion_tokens`, `temperature` filtering, Responses `store: false` `include: ['reasoning.encrypted_content']`, `function_call_arguments.done` fallback, and `content_filter` mapping.
- Fall back to prompt structured-output instructions when `tools` + `outputSchema` disable native `response_format`, handle non-image media across all 4 protocols, merge `anthropic-beta` headers, isolate multi-block Anthropic thinking signatures, classify proxy HTTP 200 `{ error }` payloads as retryable upstream errors, protect `prepareRequest`/`prepareResponse` under `ZHIN_AI_ENGINE=native`, and add zero-dep fallback in `estimateContextFixedTokens`.

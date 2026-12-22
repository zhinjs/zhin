---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Keep the prompt cache prefix intact in two places that broke it. The answer request after `prepare_reply` (streaming endpoints) now keeps the same tool list and sends `tool_choice: none` on the official OpenAI, Anthropic, DeepSeek and Gemini endpoints instead of dropping the tools, and a newly loaded tool is appended after the tools already sent instead of being placed in front of the built-in ones. Other gateways and self-hosted servers still get the answer request without tools.

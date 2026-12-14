---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
"@zhin.js/host-http": patch
"@zhin.js/gateway": patch
---

Fix 8 core/AI/scheduler/console-host audit bugs:
- Validate `schedule_kind` and `cron` before persisting jobs in `schedule_add`
- Return complete IM notify targets directly in `resolveEffectiveNotify` without merging optional fields from defaults
- Switch immediately to fallback on first `no_response` timeout using the caller signal
- Merge consecutive `user` (with `tool_result` before text/image) and `assistant` messages in native Anthropic request encoding
- Guard `getFollowUpMessages` against aborted turns and process follow-up batches iteratively in `agentLoop`
- Map `parent.type === 'guild'` to `kind: 'channel'` in `wireConversation`
- Enforce a hard bucket cap and rate-limited pruning in `LoginRateLimiter`
- Skip already-cleared `toolResult` messages in `microCompactAgentMessages`

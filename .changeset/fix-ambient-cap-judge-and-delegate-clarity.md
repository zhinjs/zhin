---
"@zhin.js/agent": patch
---

Fix ambient engagement conversation cap and judge reliability: respect `ambient.maxPerHour` when higher than the 30/hour conversation floor, disable thinking tokens in `LlmEngagementJudge` with concise reason guidance to avoid output truncation, refine the ambient judge prompt so plain-text name calls and turn handoffs without `@` are recognized as general engagement signals, and clarify `delegate.worker` guidance for multi-turn stateful tasks.

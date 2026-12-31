---
"@zhin.js/harness": patch
"@zhin.js/agent": patch
---

Overhaul ephemeral subagent (`delegate`) collaboration: support solo-agent self-delegation without bloating non-collaboration tool schemas, fix `isEntryActor` handling for `#worker` actors, inherit public and own skills in child turns, strip outbound peer collaboration tools from self workers, add `worker`, `role`, and `tools` parameters to `delegate` with cross-turn plain-text session persistence, and raise `MAX_AGENT_REPLY_CHARS` to 8,000.

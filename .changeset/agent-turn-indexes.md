---
"@zhin.js/database": patch
"@zhin.js/harness": patch
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Make the per-turn database work of the Agent independent of how much history is stored: the tables each AI turn looks up (`engagement_events`, `agent_sessions`, `agent_messages`, `agent_summaries`, `ai_user_profiles`, `ai_user_relations`, `ai_session_profiles`) get the missing indexes at startup, and the engagement journal and session store no longer repeat reads they already have the answer to.

Several instances sharing one PostgreSQL / MySQL database can now start at the same time while an index is still missing. A custom `AgentSessionRepository` must refresh `updated_at` in `setActiveLeafMessageId`, as the built-in ones do.

---
"@zhin.js/agent": patch
---

Use short skill names in `## Available skills`, `## Suggested skill`, and `discover(kind="skill")` whenever a skill's short `name` is unique among visible skills, falling back to `qualifiedName` only on name collisions. `load_skill` and `use_capability` continue to accept both short and qualified names.

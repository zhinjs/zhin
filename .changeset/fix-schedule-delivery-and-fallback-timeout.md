---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Fix silent schedule delivery failures being marked `ok` without warning logs or failure notifications, and ensure model fallbacks receive a fresh per-attempt timeout budget with accurate provider/model timeout and trace attribution.

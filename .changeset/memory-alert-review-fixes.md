---
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
---

Memory alert follow-ups: an unreadable or half-written config no longer clears `gateway.memoryAlert` (the gateway keeps its current settings), raising the threshold during an alert uses the same 90 % clear rule as samples do, an active alert shows the latest RSS, and `zhin status` no longer prints "-0MB".

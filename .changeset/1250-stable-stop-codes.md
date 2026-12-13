---
'@zhin.js/harness': patch
'@zhin.js/host-http': patch
---

Collaboration summaries keep the stable code behind a stop (`reasonCode`, and `code` on each escalation), the Workroom Catalog RPCs answer `workroom_catalog_unavailable` when the runtime provides none, and `/api/logs/stats` adds `recentErrors` for the same 24-hour window as the attention item `logs.errors` (#1250, #64).

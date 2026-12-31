---
"@zhin.js/gateway": patch
---

Coalesce and cache project-wide dependency graph checks (`#checkDependencies`) by `(resolver, projectRevision)` in `PluginManagementWorkflow` so concurrent `GET /api/plugins` inspections execute `ProjectGraphService.inspect()` once instead of $O(N^2)$ per enabled plugin while keeping `dependencies` and `restartRequired` statuses accurate.

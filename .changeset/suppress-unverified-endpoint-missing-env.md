---
"zhin.js": patch
---

Suppress false-positive `plugin.config` missing-env warnings for `${VAR}` placeholders in `zhin.config.yml` `endpoints` when the adapter is already managed by persisted database accounts holding real credentials (`drift.unverified`).

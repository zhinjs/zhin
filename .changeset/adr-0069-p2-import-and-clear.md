---
"@zhin.js/adapter": patch
"zhin.js": patch
---

ADR 0069 P2: after importing adapter accounts into the database (first-boot seed or manual `endpoint-import`), back up `zhin.config.yml` to `.zhin/backups/endpoint-import-<timestamp>/` and atomically clear the imported `endpoints` entries (degrading gracefully on read-only filesystems). Under `authority: 'snapshot'`, empty or plugin-only adapter blocks no longer synthesize a fake singleton `config_only` drift entry.

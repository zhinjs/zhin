---
"@zhin.js/agent": patch
"@zhin.js/database": patch
"@zhin.js/cli": patch
"@zhin.js/scaffold-wizard": patch
"@zhin.js/adapter": patch
"@zhin.js/adapter-weixin-ilink": patch
---

Resolve remaining #1250 items:
- Log non-fatal warnings when turn trace persistence or `AgentEventBus` listeners fail (`agent-silent-trace-and-event-failures`).
- Fix `MemoryDialect` query/update/aggregate edge cases and add full `memory-dialect.test.ts` coverage (`memory-dialect-untested`).
- Clarify `zhin packages remove/update` as skill-pack commands with non-zero exit and `zhin uninstall`/`zhin update` hints (`packages-remove-update-skillpack-only`).
- Detect `createRequire` / `require.resolve` calls in `scripts/lib/parse-imports.mjs` so `check:architecture` cannot be bypassed (`arch-check-create-require-bypass`).
- Align `scaffold-wizard` and `adapter-weixin-ilink` QR login headers and protocol handling (`weixin-ilink-login-duplicated`).
- Fall back to persisted `platformUserId` / active `selfUserId` in `sameConfigurationIdentity` when rotating revoked credentials across adapters (`revoked-credential-rotation-other-adapters`).

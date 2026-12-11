---
"@zhin.js/logger": patch
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-weixin-ilink": patch
---

Support configuring and live-updating per-account `commandPrefix` across all adapters (with DB-persisted desired config taking precedence over YAML at runtime without restarting transports) and expose configurable upstream protocol `logLevel` with redacted `@zhin.js/logger` bridging across all 8 SDK-backed adapters (`icqq`, `kook`, `qq`, `lark`, `slack`, `discord`, `email`, `weixin-ilink`).

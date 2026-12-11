---
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-email": patch
---

Replace the generic 16-line adapter console stub with native custom TSX Bot management & onboarding workbenches (`pages/index/index.tsx`) for all 6 global IM & messaging adapters (`kook`, `discord`, `telegram`, `slack`, `line`, `email`), owning platform-native onboarding, OAuth2/Webhook URL previews, provider presets, and configuration flows directly inside each adapter.

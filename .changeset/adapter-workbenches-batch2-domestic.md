---
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-weixin-ilink": patch
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-lark": patch
---

Replace the generic 16-line adapter console stub with native custom TSX Bot management & onboarding workbenches (`pages/index/index.tsx`) for all 6 domestic IM & enterprise adapters (`qq`, `weixin-ilink`, `ipad-wechat`, `dingtalk`, `wecom`, `lark`), owning platform-native QR/bind/Stream/Webhook login & configuration flows directly inside each adapter.

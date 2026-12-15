---
"@zhin.js/console-protocol": patch
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/host-http": patch
"zhin.js": patch
---

Add the authenticated, SSRF-safe `endpoint.proxy_media` Console RPC (`endpoint.view` permission), `proxySafeMediaUrl` helper with DNS/IP/redirect validation, streaming size caps, magic-byte raster image MIME sniffing, and optional platform-agnostic `refreshMediaUrl` endpoint retry hook.

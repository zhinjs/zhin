---
"@zhin.js/console-protocol": patch
"@zhin.js/core": patch
"@zhin.js/host-http": patch
"zhin.js": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-sandbox": patch
---

Support sanitized rich `segments` in live `message.receive` SSE events and `inbox.messages` RPC responses, allow bounded raster `data:image/` URLs on echoed image segments, map legacy `base64://` media URLs to `kind: 'base64'` for untrusted media validation, spool ICQQ `file` attachments with `data:` / `base64` payloads while preserving safe filenames, expose read-only `endpoint.resolve_forward` Console RPC (ADR 0049 `endpoint.view`), and support canonical `entries` in Sandbox `renderForward`.

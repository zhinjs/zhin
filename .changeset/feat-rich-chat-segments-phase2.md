---
"zhin.js": patch
"@zhin.js/host-http": patch
"@zhin.js/adapter-icqq": patch
---

Support rich Console chat segments end-to-end: preserve rich `share`/`card`/`reply` metadata and bounded `data:audio/` URLs in Console segment sanitization, parse non-forward/non-reply ICQQ `json`/`light_app` rich cards into canonical `share` segments, enrich `reply` segments in `inbox.messages` with quoted `senderName` and `summary`, and preserve proper file extensions when spooling ICQQ outbound `audio`/`record`/`video` `data:` URLs.

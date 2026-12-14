---
"@zhin.js/plugin-repeater": patch
"@zhin.js/adapter-icqq": patch
---

fix(repeater,adapter-icqq): fingerprint and replay repeatable message segments (text/face/image) instead of matching fallback placeholder text like `[动画表情]`, and deduplicate adjacent companion `[动画表情]` text segments on ICQQ `bface` messages

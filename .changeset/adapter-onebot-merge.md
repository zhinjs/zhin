---
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/gateway": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-qq": patch
---

`@zhin.js/adapter-onebot-events` is merged into `@zhin.js/adapter` as the `@zhin.js/adapter/onebot` subpath. The exports are unchanged and no longer pull in `@zhin.js/core`: replace the import and drop the old dependency. `composeSideEventName`, `parseSideEventName`, `sideEventConversation` and `senderFromId` now live in `@zhin.js/adapter`; `@zhin.js/core` keeps re-exporting them. `zhin doctor` and `zhin migrate` list the old package and point at each import to rewrite.

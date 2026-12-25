---
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-wecom": patch
---

fix(adapters): 普通文字更完整地按原文显示；@ 全体请用 `mention` 段（`target: 'all'`，Slack、Discord 现已支持）；Satori 整段字符串和企业微信文字里的标记同样按原文发送；KOOK 的 `mention` 段不再丢失

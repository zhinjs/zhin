---
"@zhin.js/adapter-github": patch
---

fix(adapter-github): 评论里的普通文字按原文显示，写在文字或 Markdown 里的 `@用户` 不再触发通知；要 @ 用户或团队请用 `mention` 段（`target` 写登录名或 `org/team`）

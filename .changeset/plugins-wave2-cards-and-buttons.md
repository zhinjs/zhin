---
"@zhin.js/plugin-music": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-60s": patch
"@zhin.js/plugin-bilibili": patch
---

Upgrade C-end utility plugins with interactive buttons and visual cards:
- `@zhin.js/plugin-music`: add inline 1–5 play buttons and source-switch buttons (`QQ` / `网易云` / `酷我` / `酷狗`) while preserving text-reply selection and plain-text fallback.
- `@zhin.js/plugin-group-suite`: add layered `welcomeCard` config (default `false`) for optional visual welcome cards with a quick check-in button.
- `@zhin.js/plugin-60s`: render daily briefing poster cards for `60s`, `moyu`, `gold`, and `fuel` commands while keeping AI tools returning plain text.
- `@zhin.js/plugin-bilibili`: render visual live-start and room cover cards via `segment.html` with exact plain-text fallback.

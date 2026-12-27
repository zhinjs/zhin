---
"@zhin.js/plugin-reminder": patch
"@zhin.js/plugin-game-hub": patch
"@zhin.js/plugin-ledger": patch
---

Upgrade C-end chat experience across reminder, game-hub, and ledger plugins:
- `@zhin.js/plugin-reminder`: add one-tap interactive Snooze 10m and Cancel buttons to `remind list` with strict owner verification and full plain-text fallback.
- `@zhin.js/plugin-game-hub`: add clickable game launcher buttons to the `games` / `游戏大厅` listing that dispatch game quick-start commands while keeping plain-text fallback intact.
- `@zhin.js/plugin-ledger`: render visual spending summary cards (`segment.html` with `@zhin.js/components`) for `ledger-stats`, `ledger-month`, and `ledger-week` in private chats while preserving exact plain-text fallback and group privacy.

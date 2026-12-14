---
"@zhin.js/plugin-content-moderation": patch
"@zhin.js/plugin-dice-duel": patch
"@zhin.js/plugin-blackjack": patch
"@zhin.js/plugin-rps": patch
"@zhin.js/plugin-tic-tac-toe": patch
"@zhin.js/plugin-music": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-lottery": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-short-url": patch
---

Fix 9 utility and game plugin audit bugs:

- `plugin-content-moderation`: map UTF-16 `TextMatch` spans onto Unicode code points in `redactText` so emojis before banned words do not shift or skip redaction.
- `game-dice-duel`: pass `parsed.choiceId` instead of hardcoded `'roll'` in `dice-choice` text fallback middleware so `2` / `放弃` quits instead of rolling.
- `plugin-music`: require strict `/^\d+$/u` in `music-selection` middleware before parsing index, and guard `QrLoginRuntime.poll()` `#active.delete(key)` calls with `this.#active.get(key) === session`.
- `plugin-calendar`: format `VALUE=DATE` CalDAV dates directly without UTC shift, honor `;TZID=...` parameters via `zonedTimeToUtc`, and skip VEVENTs with invalid/NaN `DTSTART`/`DTEND` instead of throwing `RangeError`.
- `plugin-lottery`: keep constant `pageSize` (`PAGE_SIZE`) across pages in `fetchFucaiDraws` and `fetchTicaiDraws` and slice the result to `count`.
- `game-blackjack`, `game-dice-duel`, `game-rps`, `game-tic-tac-toe`: preserve completed (`won`/`lost`/`draw`) session rows on `restart` instead of overwriting them to `'aborted'`.
- `plugin-group-suite`: scope `teachAdd` duplicate checks by `is_regex`, check duplicates before `teachMaxPerGroup`, update duplicate regex rules in place, and prune expired entries from `runtime.teachCooldowns`.
- `plugin-short-url`: cap the in-memory `store` Map at 500 entries by evicting oldest records.

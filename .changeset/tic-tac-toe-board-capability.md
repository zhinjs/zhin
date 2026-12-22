---
"@zhin.js/core": patch
"@zhin.js/plugin-game-hub": patch
"@zhin.js/plugin-tic-tac-toe": patch
---

Tic-tac-toe no longer checks the platform name to decide whether to draw the text board. The board is now the text fallback of its keyboard (new optional `fallback.text` on keyboard segments): it appears wherever buttons go out as text, and is left out wherever the buttons themselves show the board.

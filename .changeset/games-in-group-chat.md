---
"@zhin.js/core": patch
"@zhin.js/plugin-game-hub": patch
"@zhin.js/plugin-blackjack": patch
"@zhin.js/plugin-dice-duel": patch
"@zhin.js/plugin-dungeon-expedition": patch
"@zhin.js/plugin-guess-number": patch
"@zhin.js/plugin-idiom-chain": patch
"@zhin.js/plugin-roulette": patch
"@zhin.js/plugin-rps": patch
"@zhin.js/plugin-text-adventure": patch
"@zhin.js/plugin-tic-tac-toe": patch
"@zhin.js/plugin-word-riddle": patch
---

fix(games): on platforms without buttons every game card numbers its options from 1 and the printed numbers work (`fallback.numbering: 'own'`); a bystander's 「1」 no longer joins a dungeon party; 「不玩了」, 「退出」 and 「再来一局」 work without the command; a busy player is named with the game they are in instead of blaming the sender; wrong-length words during idiom chain and riddles are ordinary chat; game texts no longer show raw Markdown marks. Games outside this repository: keyboards from `buildChoiceKeyboard` / `buildGridKeyboard` print the numbers of their own map, so resolve typed numbers with `buildChoiceFallbackMap` + `resolveGameTextPayload`; end-of-game buttons are offered by their text only

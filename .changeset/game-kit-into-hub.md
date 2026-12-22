---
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
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
---

`@zhin.js/game-kit` 并入 `@zhin.js/plugin-game-hub`，旧包不再发布。游戏工具包改从 `@zhin.js/plugin-game-hub/kit` 导入；`zhin.features` 里的 `{ "package": "@zhin.js/game-kit" }` 改成 `{ "package": "@zhin.js/plugin-game-hub", "feature": "game" }`。依赖这个包不会自动启用大厅插件。`zhin doctor` 会提示仍在使用旧包的项目。

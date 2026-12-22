---
"@zhin.js/core": patch
"@zhin.js/agent": patch
"zhin.js": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-discord": patch
---

Clicking a quick reply of an AI answer on Slack or Discord now does what the button says: its text is handled as if the user had sent it to the bot. Before, such a click did nothing in a channel, and in a private chat the AI received an internal `[action: …]` text. A click never answers a pending confirmation, and approval commands (`approve`, `rule approve`) and the `bind`, `claim`, `role`, `feature` and `config set` / `config unset` commands have to be typed: a button that contains one does not run it. On Discord, a quick reply too long for a button is written as text instead of being cut. With an empty command prefix, a clicked quick reply now also matches commands.

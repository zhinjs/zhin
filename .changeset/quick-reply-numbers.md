---
"@zhin.js/core": patch
---

Replying with the number of a quick reply now does what the button says on platforms that show AI quick replies as a numbered list: its text is handled as if the user had sent it to the bot. Before, commands and the AI only saw the number itself. In a group, a bare number counts only from the person the reply answered; others mention the bot or quote its message. A number is given up once a later message lists the same number, and it never answers a pending confirmation or runs a command that has to be typed (approvals, `bind`, `claim`, `role`, `feature`, `config set`).

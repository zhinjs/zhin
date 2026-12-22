---
"@zhin.js/agent": patch
---

Start the first model request of a turn a little sooner: tool parameter schemas are converted once per declared schema instead of every turn, and a project directory that is not a git repository is re-checked at most once a minute.

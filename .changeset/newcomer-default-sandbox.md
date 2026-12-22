---
"create-zhin-app": patch
"@zhin.js/cli": patch
---

New projects include the Sandbox adapter unless `--adapter` lists others, so the first onboarding step ("try a chat") opens a working chat. `zhin new` mounts the created plugin in the project configuration, and `zhin create` run in a bot project only changes `package.json` when the capability is not built into `zhin.js` (tools go to `dependencies`).

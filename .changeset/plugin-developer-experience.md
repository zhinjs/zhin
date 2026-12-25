---
'@zhin.js/runtime': patch
'@zhin.js/kernel': patch
'@zhin.js/permission': patch
'@zhin.js/command': patch
'@zhin.js/core': patch
'@zhin.js/middleware': patch
'@zhin.js/handler': patch
'@zhin.js/tool': patch
'@zhin.js/testing': patch
'@zhin.js/cli': patch
---

Fewer silent failures while writing a plugin:

- An edit under `src/` takes effect even when the plugin has an older build in `lib/`, and `.tsx` capabilities reload when a module they import changes.
- A command that throws is logged with its name, plugin and stack, and the person who sent it gets a reply with the error number.
- A misspelled permission field in a command, middleware or tool stops it from loading, with an error that names the right field.
- `config` in commands, middlewares and message handlers is the effective configuration of the conversation.
- `pages/` is loaded without listing the Console Feature, and convention directories or files that are not loaded are named in the log and by `zhin plugin check`.
- Writing an id that contains a NUL character to a plugin table is reported once per column.
- The in-memory database of `@zhin.js/testing` supports `transaction()`.

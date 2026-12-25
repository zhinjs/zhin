---
"@zhin.js/kernel": patch
"@zhin.js/runtime": patch
"zhin.js": patch
"@zhin.js/cli": patch
---

fix: a start that fails because of one plugin names the plugin and its package, prints the stack of the original error (it rejects with `PluginStartupError`, the original error is its `cause`), and suggests `zhin disable <name>`; `zhin status` and `zhin doctor` show the same lines, and a failed hot reload logs the plugin

---
"@zhin.js/cli": patch
"@zhin.js/runtime": patch
"@zhin.js/pagemanager": patch
---

Projects created by `create-zhin-app` 1.3.19 or earlier start again after an update.

- The runtime reads `@zhin.js/page` and `@zhin.js/layout` in `zhin.features` as the `@zhin.js/console` providers, and Console pages may still import `definePage` from `@zhin.js/console-contract` or `@zhin.js/page`, so `pnpm update` no longer breaks these projects.
- `zhin migrate` moves the imports, `zhin.features` and dependencies of these packages to `@zhin.js/console` itself.
- `zhin migrate` no longer prints 「迁移完成」 while edits are left to you or the configuration is still v1: it says what is left and exits with code 1.

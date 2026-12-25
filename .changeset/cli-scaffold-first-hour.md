---
"@zhin.js/cli": patch
"create-zhin-app": patch
"@zhin.js/runtime": patch
---

Fix several commands that reported success or asked questions they should not:

- `zhin setup -y --adapter <name>` and `create-zhin-app -y --adapter <name>` no longer prompt. Credentials stay empty in `.env` and are listed at the end; an adapter that is already configured, and values already in `.env`, are kept.
- `zhin install zhin.js-<name>` declares the plugin under a valid alias (`<name>`), never one the runtime rejects.
- `zhin create tool` and `zhin new` declare `@zhin.js/tool` and `@zhin.js/skill` as required peers, so an app that installs the plugin gets them and starts. The plugin check reports required Features that are only optional peers, and the startup error names the `pnpm add` command that fixes it.
- New projects and `zhin new` plugins use the same `@types/node` range, so a workspace plugin no longer installs a second copy of the Zhin packages.
- `zhin search` also reads the marketplace index, so Chinese names and descriptions match.

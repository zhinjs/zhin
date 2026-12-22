---
"create-zhin-app": patch
"@zhin.js/cli": patch
"@zhin.js/gateway": patch
---

`@zhin.js/scaffold-wizard` is merged into `create-zhin-app` as the `create-zhin-app/wizard` subpath. The exports are unchanged: replace the import and drop the old dependency. `create-zhin-app` now packs the release version ranges it writes into new projects itself. `zhin doctor` and `zhin migrate` list the old package and point at each import to rewrite.

If `pnpm-workspace.yaml` sets `minimumReleaseAge` and exempts Zhin with `minimumReleaseAgeExclude: ['zhin.js', '@zhin.js/*']`, add `create-zhin-app` to that list: the CLI and the gateway now depend on it, and the `@zhin.js/*` pattern does not cover it.

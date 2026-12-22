---
"@zhin.js/runtime": patch
"@zhin.js/cli": patch
---

Fix plugins with a `hooks/` directory and no `zhin.features` failing to load with `PackageResolutionError`: the directory no longer infers the non-existent `@zhin.js/hook-feature` package. `zhin plugin check` now warns that `hooks/` (at the root or inside a Skill / Agent) is not loaded yet.

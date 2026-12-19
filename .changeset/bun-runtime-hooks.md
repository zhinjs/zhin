---
"@zhin.js/runtime": patch
"@zhin.js/agent": patch
---

Run on Bun 1.5+ (experimental). Bun has no `module.registerHooks()` and its `module.register()` does nothing, so the runtime now applies its loader hooks through `Bun.plugin()` there: HMR generation revisions reach a module's relative imports and package-name imports of changed workspace Plugin files (#1250), and local `.tsx` / `.jsx` keep the same JSX settings as on Node. The self-change trial no longer imports `stripTypeScriptTypes` by name (a missing export on Bun, which stopped the instance from starting); on Bun it checks syntax with Bun's transpiler.

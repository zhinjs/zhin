---
"@zhin.js/plugin-runtime": patch
"@zhin.js/runtime": patch
"@zhin.js/agent": patch
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
"zhin.js": patch
---

Run on Bun 1.5+ (experimental), through one runtime adapter layer. The new `@zhin.js/plugin-runtime/js-runtime` subpath is the only place that adapts Zhin to the JavaScript runtime (Node.js, Bun): `currentRuntime()` returns a profile with the version requirement (`assertSupported`), child process commands (`childCommand`, `childExecArguments`), module hook installation (`installModuleHooks`: Node `module.registerHooks()` / `module.register()`, Bun `Bun.plugin()`) and TypeScript stripping (`stripTypeScriptTypes`). On Bun, HMR generation revisions reach a module's relative imports and package-name imports of changed workspace Plugin files (#1250), and local `.tsx` / `.jsx` keep the same JSX settings as on Node. The gateway, the CLI daemon, the isolate transport, the self-change sandbox, the plugin check and the native-module probe spawn children through the profile; `zhin start`, `zhin doctor` and `zhin onboard` check the runtime's own version (Bun 1.4 used to pass as "Node 24" and fail later on `node:sqlite`). `pnpm check:runtime-branches` keeps runtime checks out of every other package.

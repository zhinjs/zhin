---
"@zhin.js/runtime": patch
"@zhin.js/pagemanager": patch
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
"zhin.js": patch
---

Start faster and stay smaller. The gateway (`zhin start`) no longer loads the whole CLI command tree. The host config schema validates without Ajv again (`if` / `then` / `else` and `multipleOf` are now supported natively). From the second start on, unchanged project `.ts` / `.tsx` files and (with `--no-watch`) unchanged Console pages come from `.zhin/cache/`, so the instance keeps neither the TypeScript compiler nor Node's type stripper in memory and starts no esbuild process. Measured on minimal-bot: ready in 0.8 s instead of 1.5 s, gateway plus instance about 115–136 MB instead of 186–189 MB. Container deployments should keep `.zhin/` on a persistent volume, otherwise every start is a first start.

---
"@zhin.js/host-http": patch
"@zhin.js/console-protocol": patch
"@zhin.js/host-http-contract": patch
---

Exclude unused `src/` TypeScript files from published npm tarballs (`publishConfig.exports` already points only to `lib/`), reducing `zhin.js` production install size.

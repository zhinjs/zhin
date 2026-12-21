---
"@zhin.js/cli": patch
---

`zhin start` / `zhin console` / `zhin doctor` treat a pnpm workspace member with its own `zhin.config.*` as its own project, so `pnpm dev` in the zhin monorepo (examples/minimal-bot) starts again instead of refusing with "当前目录不是项目根".

---
"@zhin.js/cli": patch
---

修复 `zhin migrate` 在固定 pnpm 10 且未设置 `minimumReleaseAge` 的工作区里，扫描升级 `plugins/*` 子包时仍向 `pnpm-workspace.yaml` 写入 `minimumReleaseAgeExclude` 的问题：根包与工作区子包共用同一套 `shouldWriteMinimumReleaseAgeExclude` 判定。

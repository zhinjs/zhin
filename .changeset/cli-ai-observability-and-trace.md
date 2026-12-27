---
"@zhin.js/agent": patch
"@zhin.js/cli": patch
---

Surface hidden `TurnTrace` diagnostics (`model_selection`, `model_fallbacks`, `model_fallback_skips`, `claim_without_tool_call`, `unexecuted_tool_notice`) in `formatTurnTrace()`, add `zhin ai purposes [list]` with `--json` support, include daily & window token totals in `zhin usage report`, and allow offline `zhin doctor --json`.

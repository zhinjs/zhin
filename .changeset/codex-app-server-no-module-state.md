---
"@zhin.js/ai": patch
---

codex-app-server: the test seam (process spawning and timing) is passed to `createCodexAppServerProvider(hooks)` / `createCodexAppServerExecution(input, hooks)` instead of being held as module-level state, so the provider passes `check:llm-runtime-boundaries` again.

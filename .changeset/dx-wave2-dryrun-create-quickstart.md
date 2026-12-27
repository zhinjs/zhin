---
'@zhin.js/agent': patch
'@zhin.js/http': patch
'zhin.js': patch
'@zhin.js/cli': patch
'create-zhin-app': patch
---

Wave-2 DX, onboarding, and schedule dry-run backend upgrades:

- Add non-mutating, non-delivering `TimerScheduler.dryRunJob` / `AssistantRuntimeHandle.jobs.dryRun`, `dryRun?: boolean` support on `POST /api/schedules/run`, and WS Console RPC `schedule:run` (`dryRun: true`).
- Extend `zhin create` with `schedule`, `skill`, and multi-file `agent` scaffolding with atomic existence checks and optional peer declarations.
- Streamline `configureAI` into a 3-step quickstart with empty API key placeholder support, provider-scoped env vars, and a non-blocking live connectivity probe.

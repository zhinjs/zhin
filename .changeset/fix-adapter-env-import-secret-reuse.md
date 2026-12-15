---
"@zhin.js/adapter": patch
"@zhin.js/client": patch
---

Fix adapter framework onboarding blockers:
- Expand `${ENV_VAR}` references into `secretRefs` on Console mutations (`add`, `replace`, `update`, `patchConfiguration`) and validate against resolved environment values.
- Resolve `${ENV_VAR}` references before `validateConfiguration` in `Adapter.importConfigured()`, reporting missing environment variables clearly.
- Only mask secret fields in Console views (keeping non-secret `env` fields such as `corpId` readable) and reuse unchanged saved secrets on `endpoint-replace`.
- Improve `AdapterConsolePage` error handling (surface backend error messages, stop locking out buttons on ordinary mutation errors) and edit/add UX.

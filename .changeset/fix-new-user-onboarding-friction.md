---
"create-zhin-app": patch
"@zhin.js/cli": patch
"@zhin.js/gateway": patch
---

Fix four new-user onboarding friction points:

- Support `-h` / `--help` in `create-zhin-app` with localized usage text and exit code 0.
- Remove hardcoded `packageManager` from generated user `package.json` to avoid Corepack version-mismatch prompts.
- Avoid false `Sandbox 首跑` warnings in `zhin doctor` on fresh minimal projects that have not installed `@zhin.js/adapter-sandbox`.
- Auto-enable `@zhin.js/adapter-sandbox` with default `{ endpoints: [{ id: 'sandbox-bot' }] }` config during `zhin install`.

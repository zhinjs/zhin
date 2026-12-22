---
'@zhin.js/runtime': minor
'@zhin.js/cli': patch
---

A package can ship several named Feature providers: `zhin.providers` lists each provider's `entry` (and an optional `featureApi`, defaulting to the package's), and a Plugin references one as `{ "package": "...", "feature": "<name>" }` in `zhin.features`. A Feature package with only named providers may omit `entry`, and a Plugin package may ship named providers next to its own entry. The Runtime keys providers by package root plus provider name (`FeatureRequirementNode.key`), so each loads, hot-reloads and mounts on its own; `selectFeatureProvider` / `featureProviderKey` are exported for tooling. Existing single-entry Feature packages are unchanged.

A package may reference its own named providers without listing itself as a dependency (also accepted by `zhin plugin check`), and a change to a named provider's `featureApi` restarts the process like a package-level `featureApi` change.

---
title: 'Upgrading: Merged and Retired Packages'
description: '@zhin.js packages that were merged into another package, renamed or removed, and deleted subpaths, their replacement imports and what to do; how zhin doctor and zhin migrate flag them'
---

# Upgrading: Merged and Retired Packages

The `@zhin.js` packages below were merged into another package, renamed or removed and get no new releases. Their last releases on the registry still depend on old Zhin packages (for example `@zhin.js/config-yaml@1.1.0` pulls in `@zhin.js/runtime@1.1.0` and `@zhin.js/plugin-runtime@1.1.9`): as long as the project depends on one directly, `node_modules` holds a second copy of a Zhin package and the single-instance check reports it. Pinning the version with `pnpm.overrides` only hides the problem: rewrite the imports and remove the dependency.

| Package | Status | Replacement import or package | What to do |
| --- | --- | --- | --- |
| `@zhin.js/adapter-onebot-events` | merged into `@zhin.js/adapter` | `@zhin.js/adapter/onebot` | rewrite the imports, depend on `@zhin.js/adapter` |
| `@zhin.js/adapter-process` | renamed `@zhin.js/adapter-sandbox` | `@zhin.js/adapter-sandbox` | depend on it, adjust the plugin configuration per its docs, remove the old dependency |
| `@zhin.js/agent-feature` | merged into `@zhin.js/agent` | `@zhin.js/agent/feature/agent`; in `zhin.features` write `{ package: '@zhin.js/agent', feature: 'agent' }` (plugins add `optional: true` and list `@zhin.js/agent` as an optional peer) | rewrite imports and the manifest, remove the dependency |
| `@zhin.js/ai-provider` | merged into `@zhin.js/ai` | `@zhin.js/ai/provider` | rewrite imports, remove the dependency |
| `@zhin.js/config-file` | merged into `@zhin.js/runtime` | `@zhin.js/runtime` (or `@zhin.js/runtime/config-file`): `YamlConfigDocument`, `JsonConfigDocument`, `createConfigDocument` | rewrite imports, remove the dependency |
| `@zhin.js/config-yaml` | retired, merged into `@zhin.js/runtime` | `import { YamlConfigDocument } from '@zhin.js/runtime'`; `YamlConfigDocumentError` is renamed `ConfigFileDocumentError`, and `ConfigDocumentParseError` and `ConfigDocumentConflictError` now extend `ConfigFileDocumentError` (`ConfigDocumentParseError` takes an extra `format` argument) | rewrite imports and `instanceof` checks, remove the dependency |
| `@zhin.js/console-app` | removed (the Console front end left this repository) | none: `zhin start` assembles the Console | remove the dependency |
| `@zhin.js/console-contract` | merged into `@zhin.js/console` | `@zhin.js/console/plugin` | rewrite imports, depend on `@zhin.js/console` instead |
| `@zhin.js/console-core` | renamed `@zhin.js/pagemanager` | `@zhin.js/pagemanager`; the browser half (`loadConsoleEntries`, `apiFetch`, …) is in `@zhin.js/client` | switch the dependency, remove the old one |
| `@zhin.js/console-protocol` | merged into `@zhin.js/console` (main entry) | `@zhin.js/console`, same exports | rewrite imports, remove the dependency |
| `@zhin.js/console-types` | merged into `@zhin.js/console` | `@zhin.js/console/entries` (check the names against its current exports) | rewrite imports, remove the dependency |
| `@zhin.js/console-ui` | renamed `@zhin.js/ui` | `@zhin.js/ui`; the subpaths (`/cn`, `/styles.css`, …) stay; change the plugin's `peerDependencies` too | rewrite imports, remove the dependency |
| `@zhin.js/contract` | merged into `@zhin.js/console` | `@zhin.js/console/entries`; import `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` from `@zhin.js/console` | rewrite imports, depend on `@zhin.js/console` instead |
| `@zhin.js/dependency` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/devteam` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/feature-kit` | merged into `@zhin.js/kernel` | `@zhin.js/kernel` (also for `declare module`) | rewrite imports, remove the dependency |
| `@zhin.js/game-kit` | merged into `@zhin.js/plugin-game-hub` | `@zhin.js/plugin-game-hub/kit`; in `zhin.features` write `{ "package": "@zhin.js/plugin-game-hub", "feature": "game" }` | rewrite the imports and the manifest, depend on `@zhin.js/plugin-game-hub`. Upgrade `zhin.js` and every game plugin together; a new game enabled next to one still on the old package fails with `Conflicting Feature provider: zhin.game` |
| `@zhin.js/game-shared` | merged into `@zhin.js/plugin-game-hub` | `@zhin.js/plugin-game-hub/kit` (rewrite against its current exports) | rewrite the imports, depend on `@zhin.js/plugin-game-hub` |
| `@zhin.js/hmr` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/host-http` | renamed `@zhin.js/http` | `@zhin.js/http`; the `/node` and `/bridge` subpaths stay (also for `declare module`) | rewrite imports, remove the dependency |
| `@zhin.js/host-http-contract` | merged into `@zhin.js/http` | `@zhin.js/http/contract` | rewrite imports, depend on `@zhin.js/http` instead |
| `@zhin.js/host-api` | removed | none: `zhin start` assembles the Console and HTTP Host | remove the dependency and its plugin configuration |
| `@zhin.js/host-router` | removed | none: `@zhin.js/http`, assembled by `zhin start`, serves HTTP | remove the dependency and its plugin configuration |
| `@zhin.js/html-renderer` | merged into `@zhin.js/components` | `@zhin.js/components/html`; the `@pixel.js/shotium` engine is now an optional peer | depend on `@zhin.js/components` and `@pixel.js/shotium`, rewrite the imports; without the engine HTML messages fall back to text |
| `@zhin.js/http-host` | removed (split into `@zhin.js/host-router` and `@zhin.js/host-api`, both removed too) | none: `@zhin.js/http`, assembled by `zhin start`, serves HTTP | remove the dependency |
| `@zhin.js/im-contract` | renamed `@zhin.js/im` | `@zhin.js/im`; the `/interaction` subpath stays (change `declare module` too) | rewrite imports, remove the dependency |
| `@zhin.js/interaction` | merged into `@zhin.js/im` | `@zhin.js/im/interaction` | rewrite imports, remove the dependency |
| `@zhin.js/isolate` | merged into `@zhin.js/runtime` | `@zhin.js/runtime/isolate` | rewrite imports, remove the dependency |
| `@zhin.js/layout` | merged into `@zhin.js/console` | `@zhin.js/console/feature/layout`; in `zhin.features` write `{ package: '@zhin.js/console', feature: 'layout' }` | rewrite imports and the manifest, depend on `@zhin.js/console` instead |
| `@zhin.js/mcp-feature` | merged into `@zhin.js/agent` | `@zhin.js/agent/feature/mcp`; in `zhin.features` write `{ package: '@zhin.js/agent', feature: 'mcp' }` (plugins add `optional: true` and list `@zhin.js/agent` as an optional peer) | rewrite imports and the manifest, remove the dependency |
| `@zhin.js/page` | merged into `@zhin.js/console` | page modules import `definePage` and friends from `@zhin.js/console/plugin` (provider internals are in the Node-only `@zhin.js/console/feature/page`); in `zhin.features` write `{ package: '@zhin.js/console', feature: 'page' }` | rewrite imports and the manifest, depend on `@zhin.js/console` instead |
| `@zhin.js/plugin-github-notify` | became the GitHub adapter | `@zhin.js/adapter-github` (webhook notifications are part of it) | depend on it, configure it per its docs, remove the old dependency |
| `@zhin.js/plugin-html-renderer` | removed | `@zhin.js/components/html` | depend on `@zhin.js/components` and `@pixel.js/shotium`, remove the old one and its plugin configuration |
| `@zhin.js/plugin-runtime` | merged into `@zhin.js/kernel` | `@zhin.js/kernel`; `@zhin.js/plugin-runtime/js-runtime` becomes `@zhin.js/kernel/js-runtime` (also for `declare module`) | rewrite imports, remove the dependency |
| `@zhin.js/plugin-test-kit` | renamed `@zhin.js/testing` | `@zhin.js/testing` (same API, same `PluginTestKit`) | rewrite imports, remove the dependency |
| `@zhin.js/plugin-voice` | removed | `@zhin.js/speech`; the config key `voice:` becomes `speech:` | switch the dependency and configuration, remove the old dependency |
| `@zhin.js/prompt-section` | merged into `@zhin.js/agent` | `@zhin.js/agent/feature/prompt-section`; in `zhin.features` write `{ package: '@zhin.js/agent', feature: 'prompt-section' }` (plugins add `optional: true` and list `@zhin.js/agent` as an optional peer) | rewrite imports and the manifest, remove the dependency |
| `@zhin.js/queue-runtime` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/satori` | removed | raster rendering now comes from `@zhin.js/components/html` | depend on `@zhin.js/components` and `@pixel.js/shotium`, remove the dependency |
| `@zhin.js/scaffold-wizard` | merged into `create-zhin-app` | `create-zhin-app/wizard` | rewrite the imports, depend on `create-zhin-app`; if `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` lists `@zhin.js/*`, add `create-zhin-app` |
| `@zhin.js/schedule-feature` | merged into `@zhin.js/core` | `@zhin.js/core/feature/schedule`; in `zhin.features` write `{ package: '@zhin.js/core', feature: 'schedule' }` (or omit `features` and let `schedules/` infer it) | rewrite imports and the manifest, remove the dependency |
| `@zhin.js/sensitive-filter` | removed | `@zhin.js/plugin-content-moderation` | depend on and configure it, remove the old dependency and its plugin configuration |
| `@zhin.js/storage-port` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/tailwind` | merged into `@zhin.js/components` | `@zhin.js/components/tailwind` | rewrite the imports, depend on `@zhin.js/components` |
| `@zhin.js/types` | retired | no direct replacement | remove the dependency once nothing uses it |
| `@zhin.js/workroom` | removed | none: declare groups or channels shared by several bots in `ai.venues`, and the collaboration scope in `collaboration` of `agents/<name>/agent.json` | remove the dependency |

"No direct replacement" means the repository history names no package that took over: those entries only tell you to remove the dependency and suggest no replacement path.

Plugin page sources (`pages/**/*.tsx`) must import from `@zhin.js/ui` and `@zhin.js/console/plugin` before the new `@zhin.js/pagemanager` can build them; the remote Console (console.zhin.dev) registers the component library under both module names, so old and new pages load.

`@zhin.js/console` 3.0.x and earlier was an early Console service plugin and is removed; from 3.1.0 on the name publishes the Console contracts (formerly `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract`). If the project configuration still loads `@zhin.js/console` as a plugin, drop that entry.

`@zhin.js/http` 1.0.x was an early HTTP service plugin and is removed; from 1.9.0 on the name publishes the HTTP Host (formerly `@zhin.js/host-http`). If the project configuration still loads `@zhin.js/http` as a plugin, drop that entry.

## Deleted subpaths

The package itself is still published, but the subpath exports below were deleted, so importing them fails at install or run time:

| Subpath | Use instead | Notes |
| --- | --- | --- |
| `@zhin.js/agent/tools` | `@zhin.js/tool` | import `defineAgentTool` from `@zhin.js/tool` and put tools in `tools/<name>/index.ts`; `toolApprovalAlways` / `toolApprovalOnce` / `toolApprovalNever` become `requiresApproval` of `defineAgentTool`, set to `'always'`, `'once'` or `'never'` |

## How the tools flag them

- The retired-packages check of `zhin doctor` reads the `package.json` of the root and of every pnpm workspace member (`dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`); each warning names the file, the replacement and the dependency to remove. An import of a deleted subpath above in the project's sources (or of a retired package no manifest declares) is a warning too, listing file and line for the first five.
- When the single-instance check reports duplicates, it first follows the chain to the direct dependency that drags the old release in (also when a workspace member depends on that old release directly); when that dependency is in the table above, the table's fix comes first, once per retired package however many old releases it drags in, and `pnpm.overrides` is only the last suggestion.
- `zhin migrate` does not upgrade the packages above, and its retired-packages step lists the `package.json` that declares each one and the imports to rewrite in the project's sources (file and line, deleted subpaths included; specifiers inside comments and other strings do not count). Where a retired package exported only its root, an import with a subpath (such as `@zhin.js/isolate/x`) gets the action but no replacement path. It finishes `@zhin.js/console-contract`, `@zhin.js/page` and `@zhin.js/layout`, which `create-zhin-app` 1.3.19 and earlier wrote into every project, by itself (imports, `zhin.features` and dependencies). For the other packages it neither rewrites sources nor removes dependencies: a retired package may export more than its replacement took over, so you confirm and edit by hand; until then it ends with 「迁移未完成」 (migration not finished) and exit code 1.
- An old scaffold updated with `pnpm update` alone, without `zhin migrate`, starts too: the runtime reads `@zhin.js/page` and `@zhin.js/layout` in `zhin.features` as the matching `@zhin.js/console` providers, and pages may still import `definePage` from `@zhin.js/console-contract` or `@zhin.js/page`. Running `zhin migrate` once is still recommended.

## Example

```ts
// before
import { YamlConfigDocument } from '@zhin.js/config-yaml';
// after
import { YamlConfigDocument } from '@zhin.js/runtime';
```

```bash
pnpm remove @zhin.js/config-yaml
# after removing the pnpm.overrides added for it
pnpm install
zhin doctor   # the single-instance check should pass
```

See also [CLI: doctor](../cli/index.md#doctor-environment-diagnostics) and [CLI: migrate](../cli/index.md#migrate).

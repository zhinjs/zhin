# Public API Surface

This checklist is the SSOT (single source of truth) for determining whether an API is public or internal. The goal: a maintainer can make a judgment on any symbol within 10 minutes without reading the implementation.

Three tiers:

| Tier | Label | Meaning |
|------|-------|---------|
| Stable Public | `stable` / `experimental` | User-facing authoring surface, commits to semver (`experimental` may be adjusted in minor releases, with prior notice in the changelog) |
| Internal | `internal` | Framework internals. Readable and debuggable, but **no guarantee against breaking changes** -- may change in any version |
| Deprecated | `deprecated` | Migrated/no longer recommended. Kept for compatibility for one minor cycle then removed |

> Annotation location: source JSDoc (`@public` / `@internal`) should be annotated in entry files first; this checklist is the complete list. When they conflict, this checklist takes precedence and a PR should be filed to correct the source.

## Stable Public (semver commitment)

### define\* Authoring Functions

> App authors should import from **`zhin.js/*` facade subpaths** (depending on `zhin.js` is enough). The "Implementation package" column is the Feature provider / `platformFeatures` mount name — **do not** separately `pnpm add` those packages.

| API | Stability | Author import | Implementation | One-liner |
|-----|-----------|---------------|----------------|-----------|
| `definePlugin` | `stable` | `zhin.js` | `@zhin.js/kernel` | Convention-based plugin entry, default export from `plugin.ts` |
| `command` | `stable` | `zhin.js/command` | `@zhin.js/command` | Command module (default export in `commands/`) |
| `defineAdapter` | `stable` | `zhin.js/adapter` | `@zhin.js/adapter` | Adapter module (default export in `adapters/`); `create(context)` normally returns `{ client, connect, activate?, send }`, while complex protocols may return an Endpoint subclass |
| `component` | `stable` | `zhin.js/component` | `@zhin.js/component` | Satori/SSR component (default export in `components/`) |
| `middleware` | `stable` | `zhin.js/middleware` | `@zhin.js/middleware` | Middleware module (default export in `middlewares/`) |
| `handler` | `stable` | `zhin.js/handler` | `@zhin.js/handler` | Lifecycle event handler (default export in `handlers/`; `/` → `.` event inference) |
| `defineAgentTool` | `experimental` | `@zhin.js/tool` (`tools/<name>/index.ts`) | `@zhin.js/tool` | AI tool module, auto-discovered by Agent |
| `defineAgentPromptSection` | `experimental` | `zhin.js/agent` (`@zhin.js/agent/feature/prompt-section`) | `@zhin.js/agent` (named provider `prompt-section`) | Generation-owned Prompt section with layer, retention budget, and profile scope |

> Note: **There is no `defineAgentSkill`**. Agent skills are pure Markdown (`skills/<name>/SKILL.md`, parsed by `parseSkillMarkdown` from `@zhin.js/skill`), not code symbols.

### Convention Directories and Files

| Convention | Stability | Consumer | One-liner |
|------------|-----------|----------|-----------|
| `plugin.ts` | `stable` | `zhin.js` | Plugin root entry, default exports `definePlugin(...)` |
| `commands/` | `stable` | `@zhin.js/command` (author import: `zhin.js/command`) | Command module directory, supports `[name]` / `[[name]]` / `[...name]` dynamic parameter segments |
| `adapters/` | `stable` | `@zhin.js/adapter` (author import: `zhin.js/adapter`) | Adapter module directory |
| `middlewares/` | `stable` | `@zhin.js/middleware` (author import: `zhin.js/middleware`) | Middleware module directory |
| `handlers/` | `stable` | `@zhin.js/handler` (author import: `zhin.js/handler`) | Lifecycle event handler directory (`/` localName segments; omit `event` → `.` event; runtime currently wires `message.receive`) |
| `tools/` | `experimental` | `@zhin.js/tool` | `tools/<name>/index.ts` is public; Agent/Skill-private Tools use the same nested `tools/` shape |
| `hooks/` | `experimental` | `@zhin.js/agent/hooks` | `hooks/<name>/index.ts`; Agent/Skill-private Hooks use the same nested `hooks/` shape. Authoring types only: the runtime does not load `hooks/` yet |
| `skills/<name>/SKILL.md` | `experimental` | `@zhin.js/skill` / Agent discovery | Skill Markdown with colocated references and scripts (published with npm packages) |
| `pages/` | `experimental` | `@zhin.js/console-page` | Console page module directory |

### Host Tokens (consumed via `context.resources.use(token)`)

| Token | Stability | Source Package | One-liner |
|-------|-----------|----------------|-----------|
| `databaseHostToken` | `stable` | `zhin.js` | Database Host capability |
| `scheduleHostToken` | `stable` | `zhin.js` | Scheduled task Host capability |
| `outboundHostToken` | `stable` | `zhin.js` | Cross-platform outbound message capability |
| `outboundMessageToken` | `stable` | `@zhin.js/core` (`zhin.js/core/runtime`) | Inbound message delivery gateway (used by adapters) |
| `httpHostToken` | `stable` | `@zhin.js/http` | HTTP/WS Host capability (used by Console, Webhooks) |

### Language and command references

The stable authoring surface at `zhin.js/i18n` includes `createTranslator`, `createFormatter`, `createMessages` (deprecated), `Locale`, `MessageCatalog`, `MessageValues`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `isLocale`, `resolveLocale`, `formatList`, `FormatListOptions`, and `projectLocaleToken`. `Message.locale`, `CommandContext.locale`, and their `formatCommand()` methods use the current operation environment; an unknown command environment returns `undefined`. Personal preference storage is an internal Host responsibility. See [localization](../configuration/localization.md) for configuration and examples.

### Agent Capability Resources

| API | Stability | Source Package | One-liner |
|-----|-----------|----------------|-----------|
| `ctx.agent` / `AgentResourceHub` | `experimental` | `@zhin.js/agent` | Generation-scoped Skill/SubAgent/MCP/Hook support resources; Tools enter `ToolIndex` only through `context.addTool()` |

### Adapter Endpoint ports

| API | Stability | Author import | One-liner |
|-----|-----------|---------------|-----------|
| `EndpointInboundMediaPort` (`roots()` / `origins()`) / `EndpointHooks.inboundMedia` / `EndpointRuntime.inboundMedia` | `experimental` | `zhin.js/adapter` | An Endpoint declares the directories it downloads inbound media into; the Agent reads an inbound local path only inside them (symbolic links resolved) and only when it passes the file policy's secret checks (#1250). Declare only directories the Endpoint itself writes. `origins()` (#1250 batch 48) declares the Endpoint's configured protocol server: inbound media and platform voice addresses keep a non-default port only on that exact origin |
| `EndpointInteractiveLimits` / `EndpointInteractiveLimitsResolver` / `EndpointHooks.interactiveLimits` / `EndpointRuntime.interactiveLimits` | `experimental` | `zhin.js/adapter` | An Endpoint narrows the static native-button declaration for one conversation (`native: false`, `maxButtons`, `disabledButtons: false`, `commandButtons: false`), e.g. DingTalk without a card template; Core writes the remaining buttons as numbered text. It can only narrow, never widen |
| `fetchOutboundMedia()` / `createOutboundMediaFetcher()` / `OutboundMediaFetchError` (`refused`) / `isOutboundMediaRefused()` / `outboundMediaNotice()` | `experimental` | `@zhin.js/core` | The only way an adapter downloads an outbound media URL on this host: public HTTPS only, connects to the address it checked, checks every redirect hop, caps size and time; a refused URL is replaced by the `outboundMediaNotice()` text and the message is still sent (#1250 batch 46). URLs the platform's servers download are not passed through it |

### Removed Legacy Hooks

| API | Stability | Source Package | One-liner |
|-----|-----------|----------------|-----------|
| `usePlugin()` / `getPlugin()` | `removed` | none (no longer exported) | The only entry is `definePlugin` + `zhin start` |
| `MessageCommand` / `CommandFeature` | `removed` | none (no longer exported) | Commands use `command` and Runtime `CommandIndex` |
| `bootstrapNode` / `zhin.js/node` | `removed` | none (subpath deleted) | The only startup entry is `zhin start` |
| `AgentMessageSenderExtra` / `SenderScope` | `removed` | none (no longer exported) | Participant identity lives only in `UserMessage.actor` |
| `buildSenderPrefix` / `applySenderExtraToUserMessage` / `stripSenderPrefixFromText` | `removed` | none (no longer exported) | The AI boundary renders participant labels from actor and never infers identity from text or extra |
| `buildSenderPrefixForMessage` | `removed` | none (no longer exported) | Core triggers return user content without encoding Agent identity |

### `zhin.config.yml` Top-Level Keys

| Key | Stability | Consumer | One-liner |
|-----|-----------|----------|-----------|
| `plugins.<key>` | `stable` | `@zhin.js/cli` assembly layer | Plugin enablement and plugin-level config |
| `endpoints[i]` | `stable` | `@zhin.js/cli` assembly layer | Adapter instance list (includes `master` / `trusted` / `commandPrefix`) |
| `commandPrefix` | `stable` | `MessageDispatcher` | Command prefix, top-level instance + per-endpoint override |
| `ai` | `stable` | `@zhin.js/cli` AI Host assembly | AI/Agent configuration |
| `http` | `stable` | `@zhin.js/http` assembly | HTTP Host configuration |
| `database` | `stable` | database Host assembly | Database configuration |
| `speech` | `stable` | speech Host assembly | Speech configuration |
| `log_level` | `stable` | `@zhin.js/cli` | Log level (`ZHIN_LOG_LEVEL` can override) |

> Other Host-level keys (`mcp` / `a2a` / `htmlRenderer` / `assistant`) are also stable top-level keys; see [Configuration Overview](../configuration/index.md) for the complete table.

### CLI Commands

| Command | Stability | Source Package | One-liner |
|---------|-----------|----------------|-----------|
| `zhin start` | `stable` | `@zhin.js/cli` | Starts the management gateway, which launches the instance (ADR 0054); `zhin runtime start` is an alias for `zhin start --foreground` |
| `zhin setup` | `stable` | `@zhin.js/cli` | Incremental configuration wizard for existing projects |
| `zhin doctor` | `stable` | `@zhin.js/cli` | Environment/config health check |
| `pnpm create zhin-app` | `stable` | `create-zhin-app` | New project scaffold |

## Internal (Readable but No Stability Guarantee)

| API | Stability | Source Package | One-liner |
|-----|-----------|----------------|-----------|
| `RootRuntime` / `RootController` | `internal` | `@zhin.js/kernel` | Root controller for plugin tree and generations |
| `CapabilitySlot` | `internal` | `@zhin.js/kernel` | Capability slot, carrier between features and projections |
| `SnapshotStore` / `RuntimeSnapshot` | `internal` | `@zhin.js/kernel` | Atomic snapshot store, input for projections |
| `AdapterIndex` | `internal` | `@zhin.js/adapter` | Adapter projection, snapshot -> Endpoint assembly |
| `CommandIndex` | `internal` | `@zhin.js/command` | Command projection, snapshot -> command routing table |
| `ToolIndex` / `SkillIndex` / `McpIndex` / `PageIndex` / `LayoutIndex`, etc. | `internal` | Various feature packages | Other projections, all internal mechanisms |
| `defineFeatureProvider` (Feature Provider protocol) | `internal` | `@zhin.js/kernel` | Protocol for adding new feature types, aimed at framework extenders, not plugin authors |
| `MessageDispatcher` | `internal` | `@zhin.js/core/runtime` | Generation-owned message dispatcher held by `InboundRuntime` |
| `EndpointRuntime` | `internal` | `@zhin.js/core/runtime` | Generation-leased Endpoint directory, control, and management boundary exposed as `ImRuntime.endpoints` |
| `RuntimeMessageEventSource` | `internal` | `@zhin.js/core/runtime` | Read-only message observation port exposed as `ImRuntime.messageEvents`; publication remains inside Core |
| `endpointInboundMediaOf()` / `endpointInboundMediaRoots()` / `endpointInboundMediaOrigins()` / `AdapterIndex.inboundMediaRoots()` · `inboundMediaOrigins()` / `ImRuntime.inboundMediaRoots()` · `inboundMediaOrigins()` / `TurnInput.inboundMediaRoots` · `inboundMediaOrigins` | `internal` | `@zhin.js/adapter` · `@zhin.js/core/runtime` · `@zhin.js/agent` | The read chain for inbound media directories: the Runtime ingress puts the producing Endpoint's declared directories into the Turn input; plugin authors only implement `inboundMedia.roots()` |
| `fetchPublicMediaBytes()` / `InboundAudioUrlTranscriber` (`transcribeUrl` may return `{ status: 'refused', code: 'speech_url_blocked' }`) | `internal` | `@zhin.js/kernel` · `@zhin.js/agent/security` · `@zhin.js/agent/runtime` | Downloads a media address a user supplied: public HTTPS only (also public HTTP with `allowHttp`, used only for platform-produced voice links; `InboundAudioUrlOrigin` tells the origin), connects to the resolved address it checked, checks every redirect hop, caps size and time; shared by the Speech Host voice download, `voice_stt`, inbound image download `fetchUrlAsBase64` and core `fetchOutboundMedia` (outbound never sets `allowHttp`) (#1250 batches 45 / 46; implemented in kernel, re-exported by agent) |
| Root Host installers (`*-host-installer.ts`) | `internal` | `@zhin.js/core/runtime` · `zhin.js/instance` | The database / outbound / component / locale installers belong to `@zhin.js/core/runtime`; the agent (`agent/host-installer.ts`), configuration, feature, schedule, restart, protocol (MCP / A2A), speech, and HTML renderer installers and Console assembly live in `packages/im/zhin/src/instance/`; assembly details may change at any time |
| `@zhin.js/harness` (Mailbox / Authority / BudgetLedger / GuardKernel / Journal) | `internal` | `@zhin.js/harness` | ADR 0048 multi-Agent collaboration microkernel, assembled by `@zhin.js/agent`; plugin authors use it through `collaboration` in `agent.json` and the collaboration tools, never as a direct dependency |

## Deprecated / Migrated

| Item | Stability | Status | One-liner |
|------|-----------|--------|-----------|
| Legacy `usePlugin()` / `getPlugin()` plugin system | `removed` | Deleted from source and the public surface | The only entry is `definePlugin` + `zhin start` |
| `MessageCommand` / classic `CommandFeature` | `removed` | Deleted from source and the public surface | Commands use `command` and Runtime `CommandIndex` |
| Core `ToolFeature` / `SkillFeature` | `removed` | Deleted from source and the public surface | Tool / Skill use Feature providers, generation projections, and Agent `CapabilityIngress` |
| Agent `FeatureCapabilityIngress` | `removed` | Deleted from source and the public surface | Agent retains only the `CapabilityIngress` that reads Runtime snapshots |
| `@zhin.js/tools` and the Agent authoring Tool bridge | `removed` | The subpath and duplicate definition/context/discovery were deleted | Author Tools through `@zhin.js/tool` and `tools/<name>/index.ts` |
| `@zhin.js/core/tool-zod` | `removed` | The Core subpath and Zod 3 structural compatibility were deleted | `@zhin.js/tool` owns the single Zod 4 / JSON Schema input contract |
| Classic Core `Adapter` / `Endpoint` runtime | `removed` | Classes, capability state, lifecycle helpers, and dedicated tests were deleted | Adapters use `defineAdapter({ createAdapter })`, `Adapter`, structural `Endpoint` / `endpointSpec`, and the generation-owned `AdapterIndex` from `zhin.js/adapter` |
| Classic Core `Plugin` runtime | `removed` | The Plugin class, Context ALS, duplicate Dispatcher, and inbound pipeline were deleted | Plugin lifecycle belongs to generation snapshots; IM dispatch only uses `ImRuntime` |
| Kernel `PluginBase` / mutable `Feature` registry | `removed` | The Plugin tree, string DI, prototype extension registry, and self-tests were deleted | Lifecycle belongs to `@zhin.js/kernel`; discovery and projection belong to `@zhin.js/kernel` |
| Kernel global Schedule getters/setters | `removed` | `get/setScheduleEngine` and `get/setScheduler` were deleted | Each `ScheduleJobEngine` owns and disposes its scheduler; Host scheduling uses a generation-owned token |
| `bootstrapNode` / `zhin.js/node` | `removed` | No longer exported | Use `zhin start` |
| `AgentOrchestrator` / `ResourceHub` | `removed` | Compatibility names are no longer exported | Use `AgentResourceHub` for capability registration; multi-Agent collaboration goes through `@zhin.js/harness` (ADR 0048) |
| "Host plugin" narrative | `deprecated` | Documentation has been consolidated | Host capabilities are now token-based (see Host Token table above), no longer a plugin concept |
| `runSupervisedInstance` (`@zhin.js/gateway/supervisor`) | `deprecated` | Still exported; the CLI no longer calls it | `zhin start` / `zhin runtime start` run the gateway with `runGateway` from `@zhin.js/gateway/server`, which supervises the instance; new code uses `runGateway`; removed after one minor cycle (#1250) |
| `examples/test-bot` as a user path | `deprecated` | Maintainer kitchen sink | User paths are minimal-bot (Stable) -> full-bot (L4); do not use test-bot config as a template |
| `plugin.yml` / Core `PluginManifest` | `removed` | Build detection, source types, and the duplicate repository manifest were deleted | Plugin identity and metadata come only from strictly validated `package.json#zhin` |

## Decision Rules (Which Tier for New APIs)

Ask three questions in order:

1. **Is this something a plugin author/user would write directly?** (define\* functions, convention directories, config keys, CLI commands, Host tokens)
   -> Yes: default to **Stable Public**. AI/Console and other surfaces that haven't converged yet should be labeled `experimental` first, then promoted to `stable` after convergence.
2. **Is this a mechanism in the snapshot -> projection -> assembly pipeline?** (`*Index`, `SnapshotStore`, `CapabilitySlot`, installer, dispatcher, Feature Provider protocol)
   -> Yes: default to **Internal**. Internal mechanisms do not become public just because they are exported (for cross-package reuse).
3. **Removing/replacing an existing public API?**
   -> First label `deprecated` (JSDoc `@deprecated` + move in this checklist + note in changelog), **keep for at least one minor cycle** before removal; removal itself is a breaking change, handled via major bump or per the repo's release conventions.

Fallback: when in doubt, treat it as **Internal** -- promoting from internal to public does not break anyone; the reverse is a breaking change.

Related docs: [Code Conventions](./conventions.md), [Development Workflow & CI Gates](./development.md), [Plugin Model](../concepts/plugin-model.md).

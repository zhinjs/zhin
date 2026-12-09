---
title: Code Conventions
---

# Code Conventions

These conventions are not style preferences -- most have corresponding harness CI gates (see [Development Workflow](./development.md)), and violations will directly fail CI. Read the root `AGENTS.md` before making changes.

## TypeScript & Modules

- The entire repo uses TypeScript ESM. **Local relative imports must include the `.js` extension**:

```ts
import { DisposeStack } from './dispose.js';        // OK
import { DisposeStack } from './dispose';           // Wrong
```

- Node-side source goes in `src/`, build output in `lib/`; browser-side source goes in `client/`, output in `dist/`.
- New workspace packages must be placed in a directory covered by `pnpm-workspace.yaml` and have their own `package.json`.
- The `overrides` in `pnpm-workspace.yaml` handle a large number of security version bumps (undici, hono, tar, js-yaml, nodemailer, etc.) -- do not casually remove or modify them; note the constraints from `pnpm check:dependency-policy` when adding new dependencies.

## New Plugins: Plugin Runtime (Default)

The only startup path is `zhin start` (the management gateway launches the instance; `zhin runtime start` is an alias for `zhin start --foreground`). For new plugins:

- `plugin.ts` default-exports `definePlugin()` (import from `zhin.js`)
- Capabilities go in convention directories (`commands/` -> `defineCommand`, `tools/` -> `defineAgentTool`, ...), one default export per file
- **Do not** use `usePlugin()` / `getPlugin()` / `MessageCommand` anymore

See [Writing Your First Plugin](../getting-started/first-plugin.md), [definePlugin](../authoring/define-plugin.md).

## Removed: `zhin.js/node`

`zhin.js/node` and `bootstrapNode` have been deleted and are no longer exported. The only startup entry is `definePlugin()` + `zhin start`. New features must use Plugin Runtime. Migration guide: `.github/skills/migrate-zhin-plugin-runtime`.

## Generation State: Snapshot Resources

Shared connections, databases, and other stateful objects must be provided through
`context.resources.provide` during setup and resolved from the Generation View held by the current
operation. Do not add module-level `let` singletons, latest-value stacks, or
`createGenerationStore`: they cross Root boundaries and can expose a shadow candidate before
commit. `createGenerationStore` has been removed from the public API, and the repository gate
prevents it from returning to production source. See [Module State](../authoring/module-state.md).

## WS/SSE Endpoints: createEndpointLifecycle

Long-lived connection endpoints (WS/SSE adapters like napcat, milky, onebot11/12) should use `createEndpointLifecycle` (`@zhin.js/adapter`) for start/stop/reconnect/heartbeat handling instead of hand-writing state machines:

- State machine: `idle -> connecting -> open -> reconnecting -> open ... -> stopped / closed`.
- `start(connectFn)`: On connection failure, automatically resets to `idle` without arming reconnection.
- `stop()`: Clears all timers, calls the force-close function, wakes up racing waits, and never reconnects.
- `handle.notifyClosed()`: Called by the adapter when the peer disconnects; only reconnects with exponential backoff + jitter when the connection was previously open.
- `startHeartbeat(fn, interval)`: Heartbeat + watchdog; when N consecutive rounds receive no response (no `notifyHeartbeatAck()`), it proactively force-closes, and reconnection is driven by the close event.
- Backoff parameters are configurable: `initialIntervalMs` (default 5000), `multiplier` (default 2), `maxIntervalMs` (default 60000), `jitterMs`, `maxAttempts` (default Infinity).

Adapter-specific logic (e.g. agent registration/deregistration) stays on the adapter side. On `start` failure, deregistration must be symmetric.

## Unified Message Chain

All outbound messages must flow through the unified chain; bypassing it is forbidden (gate: `pnpm check:harness-paths`):

```mermaid
flowchart LR
  reply["Message.$reply /<br/>Runtime outbound port"] --> render["OutboundRenderer"]
  render --> middleware["outbound middleware<br/>target: 'outbound'"]
  middleware --> endpoint["Platform Endpoint"]
```

For cross-platform outbound messages (sending from one platform to another), use `root.inject(adapter).sendMessage` -- do not operate on Endpoints directly.

Adapter Agent tools (`plugins/adapters/<name>/agents/**`) must not call a platform SDK / Client send API either: send to the current conversation with `context.use(outboundMessageToken).send({ requester, conversation, content })`, expressing platform-specific content as the adapter's namespaced segment (such as `discord:embed`, `telegram:poll`, `telegram:sticker`, `napcat:node`) that its outbound encoder renders. `check:harness-paths` scans for such calls; a call the outbound chain cannot express (creating a forum post, a work notice) is recorded with its reason in `scripts/agent-send-bypass-allowlist.json`.

Plugin code (everything under `plugins/**` except an adapter's own `src/` and `adapters/` implementation — games, services and utils included — and `examples/**`) and the framework host sources are scanned by `check:harness-paths` too. These fail the check:

- calling `$sendMessage()` (including `obj['$sendMessage'](` and `$sendMessage?.(`);
- a send-family method on `endpoint` / `lease` / `$client` / `bot` (`send`, `send*Message`, `send*Msg`, `sendPhoto`, ...; platform actions such as `sendLike` are not sends);
- an IM-specific method on `client` / `transport` / `sdk` (`send*Message`, `send*Msg`, `sendPhoto` / `sendFile` / ..., `postMessage`). Those three names are also what AWS SDK clients, WebSockets and MCP / A2A transports are usually called, so a bare `.send(` (`client.send(new PutObjectCommand())`, `transport.send(frame)`) does not count;
- `send` / `sendTarget` on `adapterIndex` / `adapters`.

`obj!.send(`, `(obj as T).send(`, `obj?.send?.(`, `obj['send'](` and call chains broken across lines all count: the rules run on the whole file and each match is mapped back to its line. Comments are blanked first by `scripts/lib/strip-comments.mjs`, which knows strings, template literals and regexes, so `'a//'` or `"/*"` cannot hide the code after it. The rules live in `scripts/lib/send-bypass-rules.mjs`; the self-change trial (`packages/im/agent/src/self-change/trial.ts`) uses the same patterns and the same comment stripping (tests keep the two in sync) and runs the rules on the raw text as well, so forbidden code written in a comment also fails a draft's trial. Exceptions go in the same allowlist, `scripts/agent-send-bypass-allowlist.json`: plugin / host exceptions as `{ file, rule, text, reason }` (`rule` is the rule id), adapter Agent tool (`plugins/adapters/*/agents/**`) exceptions as `{ file, call, text, reason }` (`call` is the call name); `text` limits the entry to lines containing that fragment; it is required on `rule` entries (a test rejects one without it) and optional on `call` entries.

This is a lint-level guard rail: destructuring (`const { send } = endpoint`), aliasing, `.bind` / `.call` and other indirection are out of its reach. The real constraint is that the runtime never hands an Endpoint to plugin code (plugins send through the outbound port or `$reply` / `$sendTo`; `Message.$client` still exposes the native platform client, and send calls on it are caught by the rules above), plus the owner's manual approval of every self-change draft.

`check:no-removed-plugin-api` rejects the deleted `zhin.js/node` entry through `from`, `import()`, `require()`, `require.resolve()` and `import.meta.resolve()`, with quotes or backticks, subpaths included; specifiers assembled at run time (`import(base + '/node')`) are not handled. The self-change trial uses the same regex (asserted by a test).

## Host Token Pattern

The HTTP Host (`@zhin.js/host-http`) authenticates every request with a Bearer credential:

- Client requests include `Authorization: Bearer <token>` (a session token, an API token, or `http.token` before setup); the server resolves it with `TokenRegistry` (`packages/host/http/src/token-registry.ts`), with `extractBearerToken` parsing the header.
- Token comparison uses `timingSafeEqualString` (constant-time comparison) -- do not hand-write `===` comparisons.
- Access control lives in the database (ADR 0049): `http.token` is only a bootstrap token (valid until the first owner exists); users sign in for a session token and automation uses user-issued API tokens. `TokenRegistry.authenticate` resolves a credential to a principal (`ConsolePrincipal`).
- Every `/api` route and every Console RPC must be listed in the permission map of `@zhin.js/console-protocol` (`CONSOLE_HTTP_PERMISSIONS` / `CONSOLE_RPC_PERMISSIONS`); unlisted ones are denied to every account, owners included. Register the permission whenever you add a route or RPC.
- Plugin Webhooks and reverse WebSockets don't use Console accounts: mount them with `ws(path, { auth: 'protocol' })` and authenticate with the plugin's own credential (for example `verifyProtocolAccessToken`).

## Testing Conventions

- Tests use Vitest, configured in the root `vitest.config.ts`: `globals: true` (no need to import `describe`/`it`/`expect`), `environment: 'node'`, matching `**/*.test.ts`.
- File-level isolation is enabled (`isolate: true`) to prevent `vi.spyOn` / `vi.mock` leakage across files; do not rely on cross-file global state in tests.
- Coverage thresholds (v8 provider): lines 45% / branches 35%.
- **Database regression tests prefer real SQLite**: `basic/database` tests use Node's built-in `node:sqlite` `DatabaseSync` to run against the real dialect (requires Node 22.5+, 24+ recommended; skipped when the version is insufficient), rather than mocking the SQL layer.
- Prefer `pnpm --filter <pkg> test` for single-package testing; `pnpm test` for full runs.

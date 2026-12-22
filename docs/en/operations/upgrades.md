---
title: "Version Compatibility and Migration"
description: "Upgrade Zhin safely: compatibility boundaries, preparation, execution steps, when to roll back, and plugin authors' versioning duties"
---

# Upgrade Zhin, not just a version string

An upgrade changes dependencies, Feature APIs, configuration, durable data and the running plugin versions. The safe flow is: **rehearse first, back up, then verify against what actually runs**.

A routine patch upgrade usually needs only:

```bash
npx @zhin.js/cli@latest migrate --dry-run  # rehearse with the latest CLI (migration rules ship with it)
npx @zhin.js/cli@latest migrate            # upgrade (or pnpm dlx @zhin.js/cli@latest migrate)
npx zhin doctor && pnpm test # check
npx zhin start --once --mode test  # assembly smoke test
```

`npx zhin migrate` runs the CLI **installed in the project**, and the migration rules ship with the CLI: an older CLI rewrites the project by its older rules (1.9.x, for example, adds a `daemon` script and writes pinned `minimumReleaseAgeExclude` entries even where no `minimumReleaseAge` is set). So prefer running the latest CLI directly: `npx @zhin.js/cli@latest migrate` (or `pnpm dlx @zhin.js/cli@latest migrate`), which needs no change to the project first; alternatively `pnpm add @zhin.js/cli@latest`, then `npx zhin migrate`. When the project enables `minimumReleaseAge` (pnpm's release cooldown), a just-published CLI may not install into the project yet; use npx / pnpm dlx then. Before changing anything, migrate now compares the running CLI with the registry's latest `@zhin.js/cli`: when it is behind, both `--dry-run` and a real run print a prominent yellow warning with those options and then continue by the current CLI's rules. It never stops, so a locked exact version and the release cooldown keep working, and CI does not fail after every new release. Migrate also cleans up what older releases added, listing it in `--dry-run`: a `scripts.daemon` that matches `zhin start --mode production --no-watch` after trimming and collapsing repeated whitespace (a command that differs by more than whitespace stays), and the Zhin `name@version` exclusions in a project that no `minimumReleaseAge` gate applies to (other entries stay).

For production, follow the full flow below and take a backup first. Stop the Bot before upgrading so dependency directories are not replaced under a running process.

## What to do for this batch (2026-12) {#2026-12-batch}

The steps this batch of patch / minor releases needs:

- **Webhook callbacks need a credential**: without one, OneBot12, Milky, NapCat, Satori and Lark accept only loopback callbacks. See [Adapter webhooks](#webhook-credentials) below.
- **Replace `@zhin.js/html-renderer` with `@zhin.js/components`**: `pnpm add @zhin.js/components@latest @pixel.js/shotium` and import from `@zhin.js/components/html`. Without `@pixel.js/shotium`, HTML messages fall back to text. When the project needs HTML rendering, `zhin doctor --fix` writes both packages; see [Retired packages](../migrations/retired-packages.md).
- **Upgrade `zhin.js` and every game plugin together**: `@zhin.js/game-kit` is merged into `@zhin.js/plugin-game-hub` (the `/kit` subpath). New games need the runtime from the same batch, and enabling them next to an old or third-party game that still depends on `@zhin.js/game-kit` fails with `Conflicting Feature provider: zhin.game`.
- **Persist `.zhin/` in container deployments**: from the second start on, transformed project sources and (with `--no-watch`) Console pages come from `.zhin/cache/`, so startup is faster and memory smaller. If `.zhin/` is not on a persistent volume, every start is a first start. `.zhin/` also holds the Console account store and keys, which must persist anyway; see [Production](./production.md).

## Adapter webhooks: loopback callers only until a credential is set {#webhook-credentials}

**This changes behaviour.** Without a credential, the HTTP callbacks of OneBot12, Milky, NapCat, Satori and Lark accept only direct requests from the same machine. A platform that calls back from another host or container, or through a reverse proxy, is refused and the bot receives no messages. Before upgrading, configure the credential and enter the same value on the platform side:

| Adapter | Setting |
| --- | --- |
| OneBot12, Milky, NapCat | `access_token` (also the key of NapCat's `X-Signature` reports) |
| Satori | `token` |
| Lark / Feishu | `verificationToken` or `encryptKey` |

Two more: when `webhook.secretToken` is omitted, Telegram derives a secret from the bot token and registers it through `setWebhook` at startup, with no configuration change. WeChat MP accepts only encrypted messages in secure mode (`encryptMode: secure`), so `encodingAESKey` is required there.

## Upgrading to `@zhin.js/cli` 1.2: Console access control {#console-access-control}

1.2 stores Console users, roles and API tokens in the database: `http.token` only creates the first owner, `http.tokens` is removed (the Host refuses to start while it is configured), and automation uses an API token from `ZHIN_CONSOLE_TOKEN`. See [Upgrading to Console access control](../migrations/console-access-control.md) for the full steps.

## Upgrading to the management gateway: `zhin start` {#management-gateway}

`zhin start` now starts the long-lived management gateway (ADR 0054), which launches and supervises the instance. Full steps (dependencies, systemd / Docker / PM2, HTTP routes moving to `Request` / `Response`, reverse WebSockets, plugin permissions, logs and SQLite): [Upgrading to the management gateway](../migrations/management-gateway.md). Key points:

- **It runs in the background by default.** For development, systemd, Docker and PM2 use `zhin start --foreground` (`zhin runtime start` is its alias, so existing scripts keep working). Scaffolded `pnpm dev` becomes `zhin start --foreground --watch source config` and `pnpm start` becomes `zhin start --foreground --mode production --no-watch`.
- **An instance crash no longer ends the process**: crashes are restarted under the 10-per-minute storm guard; past it the instance stays `crashed` and the gateway keeps running. Only SIGTERM / Ctrl+C / `zhin stop` end the gateway (exit code 0 / 130). Monitoring that relied on the process exit code to detect instance crashes should read `zhin status --json`, `/pub/health` or `/pub/ready` instead.
- **`zhin stop` / `restart` / `status` / `logs`** talk to the gateway over the local control socket `.zhin/gateway.sock` (`0600`) and must run as the user that started it. `zhin stop` still stops an older process that only wrote `.zhin.pid`.
- **`zhin install` / `uninstall` / `update`** go through the gateway while it runs (stop instance → install → start instance, rolled back on failure); git URLs, local paths and `--save-dev` need `zhin stop` first.
- `--daemon` no longer means "foreground with crash restarts": crash restarts apply to every mode and `--daemon` only selects a background run.

## Adapter API 2: this patch batch's plugin boundary {#adapter-api-2}

This patch batch intentionally changes plugin interfaces. `1.1.x` alone does not prove compatibility.
The following are the first target versions, not a claim that publication has already occurred.
Verify the formal release inventory, then upgrade the complete dependency set and lockfile together.

| Package / contract | Last old-interface version | First new-interface version |
| --- | --- | --- |
| `zhin.js` | `1.1.18` | `1.1.19` |
| `@zhin.js/core` | `1.1.53` | `1.1.54` |
| `@zhin.js/adapter` | `1.1.25`, Feature API `1.0.0` | `1.1.26`, Feature API `2.0.0` |
| `@zhin.js/feature-kit` | `1.1.9` | `1.1.10` |
| Runtime / Isolate | `1.1.15` | `1.1.16` |
| Plugin Runtime / Agent | `1.1.17` / `1.1.44` | `1.1.18` / `1.1.45` |
| 19 other official platform adapters | Each package `1.1.18` | Each package `1.1.19` |
| Bilibili / Bilibili-live adapters | Each package `0.1.1` | Each package `0.1.2` |
| Sandbox adapter | `1.1.20` | `1.1.21` |

New adapters declare `{ "package": "@zhin.js/adapter", "api": "^2.0.0" }` in `zhin.features`.
The existing Feature API check refuses explicit `^1.0.0` consumers on API 2 and `^2.0.0` consumers
on API 1. `zhin.engine` keeps its independent `^1.0.0` contract; it is not the npm version above.
Missing `api` metadata keeps its existing behavior. It does not certify compatibility: authors and
operators must check actual dependency versions, old API use and the lockfile. Old npm tarballs'
broad peer ranges cannot be changed retroactively.

Republish custom adapters using `createAdapter`, actual Client inheritance and `endpointSpec`.
Augment `AdapterRegistry` only through a directly declared FeatureKit peer/dev dependency. Migrate
control/management methods to named requests and Host controls to canonical message/conversation
refs without redundant account selectors. Preserve third-party SDK signatures. Supply Satori and
OneBot12 `platform + userId`, and the actual WeCom `agentId`. See [adapter authoring](../authoring/adapters.md).

Rehearse on copied data first. Back up the old lockfile, account identities and encryption-key
material, databases, plugin state, Owner approvals and any existing migration plans/journals.
Historical aliases do not automatically select an account, parent channel or thread. Use the
authenticated `/api/data-migrations` preview to select exact targets and prepare a plan, then
explicitly apply. Application leaves maintenance paused; inspect and resume separately. No automatic
notification replay, game deadline extension or permission recovery occurs. Reconcile after an
unknown/disconnected outcome instead of treating an absent receipt as proof that retry is safe.

Owner V2 approvals remain inactive historical grants; new writes use V3. Old code cannot read V3,
so rollback needs matching code, lockfile and verified data, not just an npm downgrade. Restore
requires unchanged after-images; preserve later business writes and resolve conflicts explicitly.
Keep plans/domain journals and require fresh authorization for historical permissions. These
instructions do not authorize real account operations, publishing, deployment or production migration.

## Upgrading from 1.1.13 or earlier: configVersion 2 {#configversion-2}

::: warning Breaking config change
Starting with `@zhin.js/cli` 1.1.14 the Runtime only accepts `configVersion: 2` (flat plugin configuration). After a `^1.1.x` project picks up the new packages, the old config is rejected at startup with an error containing `configVersion must be 2`; newer CLIs say "Detected a v1 configuration" directly. Migrate in this order and do not skip steps.
:::

1. **Stop the Bot before upgrading dependencies.** pnpm removes old version directories during the upgrade, so a running process can crash mid-upgrade or load a mix of old and new files.

   ```bash
   zhin stop   # also stop foreground, systemd, pm2 or launchd managed processes
   ```

2. **Upgrade to a CLI that has the migration command (1.1.14 or later).** `zhin migrate` in 1.1.13 and earlier only upgrades dependencies and scripts and has no `instances` subcommand.

   ```bash
   pnpm add zhin.js@latest @zhin.js/cli@latest
   pnpm install
   ```

   Older `zhin migrate` versions also rewrite exact pinned versions to `latest`, so check with `--dry-run` first; newer versions keep pins by default.

3. **Preview the config migration** (writes nothing and prints no config values):

   ```bash
   zhin migrate instances
   ```

4. **Apply it** (originals are backed up first):

   ```bash
   zhin migrate instances --apply
   ```

   Originals are kept in `.zhin/instance-declarations-migration/`; newer CLIs also copy them to `.zhin/backups/config-v2-<timestamp>/` and print that path.

5. **Check and start again**:

   ```bash
   zhin config check
   zhin doctor
   pnpm start
   ```

**Restore**: keep the Bot stopped and run `zhin migrate instances --recover rollback`, or copy the files back to the paths listed in the backup's `manifest.json` and delete `.zhin/instance-declarations-migration`. If a migration was interrupted, `--recover continue` finishes it. To run the old version again you also need to restore dependencies and the lockfile to 1.1.13.

Cases the tool refuses to convert automatically (nested plugins, per-mount optional, instance names colliding with reserved keys) are covered in [Migrating to flat plugin configuration](../migrations/plugin-instance-declarations.md).

## Compatibility boundaries

| Boundary | Contract |
| --- | --- |
| Node | `>=22.19.0` |
| Root and plugin | semver in `package.json#zhin.engine` |
| Feature consumer/provider | `features[].api` and Feature `featureApi` |
| Zhin package family | one resolved release combination in the lockfile |
| Console | public Host REST/RPC/SSE contract and public client types |
| Durable data | version-specific schema, Journal, and migration notes |

Commit the production lockfile and never boot from a drifting `latest` resolution. `zhin migrate` targets non-workspace Zhin dependencies at `latest`; it is an explicit upgrade action, not a deployment command.

Explicit `workspace:` dependencies are always preserved, including when migration runs from a workspace child package. A missing `pnpm-workspace.yaml` in the current directory does not turn a local link into a registry dependency. Fix workspace declarations and package names when resolution fails rather than changing the dependency source during migration.

`migrate` installs dependencies by default; only `--no-install` skips installation. The pnpm install refreshes the lockfile to match the migrated manifest (`--no-frozen-lockfile`, including in CI). If the current directory has only an npm lockfile but declares `workspace:` dependencies, migration stops before changing files because npm cannot install that protocol. Check the pnpm workspace configuration first, or explicitly use `--no-install` to migrate only the manifest and handle installation separately.

## Before upgrading

```bash
zhin migrate --dry-run
zhin doctor
```

Read root Changesets/CHANGELOG and affected package notes. Check breaking manifests, Feature APIs, removed config, database migrations, and Adapter connection changes.

Create one checkpoint: Git commit, `package.json`, lockfile, config, `.env` key inventory, database snapshot (including `engagement_events`), and `data/schedule-jobs.json`. Protect secret values separately.

## Execute

1. On a copy or staging environment, rehearse with the latest CLI: `npx @zhin.js/cli@latest migrate --dry-run` (or `pnpm dlx`; alternatively `pnpm add @zhin.js/cli@latest`, then `zhin migrate --dry-run`).
2. Enter a maintenance window and stop the Bot and any ingress that creates new side effects (before upgrading dependencies).
3. Run the same CLI you rehearsed with: `npx @zhin.js/cli@latest migrate` (or `pnpm dlx @zhin.js/cli@latest migrate`; a project that ran `pnpm add @zhin.js/cli@latest` before the rehearsal can use `zhin migrate`), and review package, script, and directory changes.
4. Run doctor, type checks, tests, and `zhin start --once --mode test`.
5. Start production and accept Sandbox, a real Endpoint, Agent, and multi-Agent collaboration (when `ai.venues` is configured).

Never share one writable SQLite file or file Journal between live instances. Blue/green release needs isolated copies and an explicit cutover; only one instance may own write authority.

## Rollback decision

Stop the release if the candidate cannot publish, Endpoints cannot recover, SSE history has an unrebuildable gap, startup is refused because the config still has removed keys (such as `ai.workrooms` or `a2a.workroomCallbacks`), or a data migration has no recovery plan.

Restore the complete checkpoint. Database recovery cannot undo real messages, approvals, Git operations, or payments. Use idempotency keys, Effect Ledger, or human compensation for external effects.

## Plugin author responsibility

- Use a major changeset for breaking public API.
- Update provider, consumer requirements, and API surface snapshots with a Feature API.
- Reject removed config with a migration target; do not retain a silent dual path.
- Install the real tarball before release and verify JS entry, `files`, peers, and README.

See [Production deployment and operations](./production).

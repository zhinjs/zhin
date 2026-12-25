---
title: "Production Deployment and Operations"
description: "Run the bot as a recoverable service: release checks, reverse proxy and auth, Docker / systemd / Kubernetes templates, supervision, backup, monitoring and rollback"
---

# Run Zhin as a recoverable service

Use this for a single Bot, a multi-Bot collaboration venue, or Remote Console. The goal is explicit ownership for process, ingress, secrets, state, monitoring, backup, and recovery. No machine yet? See [No server?](./without-server.md).

## Six things to have before going live

| Item | How | Details |
| --- | --- | --- |
| Pinned dependencies | Commit the lockfile; never run production on drifting `latest` | [1. Release baseline](#_1-release-baseline) |
| Host not exposed directly | Bind the Host to `127.0.0.1` and terminate HTTPS at a reverse proxy | [2. Network and authentication](#_2-network-and-authentication) |
| Secrets only via environment | `HTTP_TOKEN` (the bootstrap token), platform credentials and model keys live in `.env` or a secret manager | [2. Network and authentication](#_2-network-and-authentication) |
| Create the Console owner before opening the port | `zhin console init`, or the Console wizard while the Host is reachable only locally; the bootstrap token stops working afterwards | [Creating the first owner](#first-owner) |
| Automatic restart on crash | Supervise with Docker, systemd or Kubernetes | [3. Templates](#_3-copy-ready-deployment-templates) · [4. Supervision](#_4-process-supervision) |
| Recoverable data | Back up the database, `.zhin/` and `data/schedule-jobs.json` regularly, and rehearse restores | [5. Durable state and backup](#_5-durable-state-and-backup) |

Use `/pub/health` and `/pub/ready` for health checks; see [6. Monitoring and alerts](#_6-monitoring-and-alerts).

For rules deployers keep running into (yml accounts are only a first-start seed, `--watch` does not save re-logins, MCP servers must be bound to an Agent, when fallback models switch, and more) see [Gotchas and counter-intuitive behavior](./gotchas.md).

## 1. Release baseline

- Use Node `>=22.19.0` (projects and the compiled IM library) and commit the lockfile.
- Run `zhin doctor`, `pnpm build`, and project tests.
- Run `zhin start --once --mode test` to prove assembly (one foreground run; the gateway exits with the instance).
- Record the commit, lockfile hash, configuration version, and data restore point.

The minimum production configuration is an executable fixture:

<<< ../../snippets/production/zhin.config.yml

Inject secrets only through environment variables. The fixture binds to loopback and expects a same-host TLS proxy. Use `0.0.0.0` only when a container or separate gateway must connect directly.

## 2. Network and authentication

```mermaid
flowchart LR
  U[Console / Platform] -->|HTTPS| P[Reverse proxy]
  P -->|HTTP :8068| H[Zhin HTTP Host]
  H --> E[REST / RPC / SSE]
  H --> W[Webhook / Sandbox WS]
```

The proxy must preserve Authorization, raw Webhook bodies, SSE streaming, and WebSocket Upgrade. Never cache `/api/events` or rewrite a body that a platform signature covers.

Replace `bot.example.com` with your domain (pointing at this server). Caddy obtains the certificate itself; for nginx you provide one:

::: code-group
```text [Caddy]
# /etc/caddy/Caddyfile
bot.example.com {
	reverse_proxy 127.0.0.1:8068
}
```

```nginx [nginx]
# /etc/nginx/conf.d/zhin.conf
map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  listen 443 ssl;
  server_name bot.example.com;
  ssl_certificate     /etc/ssl/bot.example.com/fullchain.pem;
  ssl_certificate_key /etc/ssl/bot.example.com/privkey.pem;
  client_max_body_size 64m;

  location / {
    proxy_pass http://127.0.0.1:8068;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 1h;
  }
}
```
:::

Reload the proxy and check; a 200 means it works:

```bash
curl -i https://bot.example.com/pub/health
```

Open the Console at `https://console.zhin.dev/?apiBaseUrl=https%3A%2F%2Fbot.example.com` and sign in with the owner account.

Behind a reverse proxy, set `http.trustProxy`; otherwise login rate limiting and audit IPs only see the proxy:

```yaml
http:
  host: 127.0.0.1
  trustProxy: [loopback]   # trust the same-host proxy only; also accepts IPs / CIDRs, a hop count, or true
```

When Zhin runs in a container and the proxy on the host, the peer is the Docker bridge address: use `trustProxy: [private]`.

It is off by default: the TCP peer is the client and any client-supplied `X-Forwarded-For` / `Forwarded` is ignored. When on, forwarding headers count only when sent by a trusted proxy, walked from the proxy towards the client up to the first untrusted hop. A proxied request (one carrying a forwarding header) never counts as local: adapter reverse WebSockets without `access_token` and the MCP / A2A localhost exemption refuse it, so endpoints exposed through a same-host proxy need credentials.

`GET /pub/health` reports process liveness. `GET /pub/ready` reports runtime readiness, returning 503 before the first committed generation and 200 when required components are ready. The public response contains only `ready`.

By default a committed generation and initialized Database Host are required. Configure additional requirements explicitly:

```yaml
http:
  readiness:
    database: true
    endpoints:
      - owner: root/sandbox
        name: sandbox~sandbox-bot
    # Optional AI requirement; omit for IM-only projects:
    # agents: [zhin]
```

`owner` is the exact plugin instance path. `name` is the stable last part of the capability ID: `adapter-slot~endpoints[].id` for expanded accounts, otherwise the adapter slot. Display names are not selectors. Unlisted endpoints are optional; missing or disabled required instances fail readiness.

<a id="account-start"></a>
**Account logins do not hold back instance readiness.** The instance reports ready once its generation is committed, without waiting for every account (Endpoint) to log in: at startup each account gets a grace period of about 3 seconds, accounts that finish within it come online before ready as before, and the rest keep starting in the background. A 200 from `/pub/ready` or a running instance in `zhin start` therefore does not mean the accounts are online; list an account under `http.readiness.endpoints` above when readiness must wait for it.

- An account whose background start fails is retried automatically with backoff: 5 seconds first, doubling up to 5 minutes, with ±20% jitter and no attempt limit. Each failure logs one `endpoint_start_failed` line with the error class, code, `category` and a **redacted raw message** `reason`: the account's credential values (fields with credential-like names, resolved `${VAR}` references and the credential fields the adapter declares, such as `sessdata` / `biliJct` / `buvid3` for Bilibili Live), URL userinfo and query strings, token-like runs of 24 or more characters and words containing secret / token / password / cookie / credential / api key are replaced with `***`, at most 200 characters. Redaction follows known patterns and cannot guarantee that every form of sensitive SDK text is caught; review logs before sharing them. `startFailure` / `lastError` in the Console and APIs carry only a fixed text built from the category and code, never the raw message.
- No automatic retry for configuration errors, unsupported configuration and interactive logins (`login.mode: interactive`, such as ICQQ QR code or device lock): those accounts stay in "start failed" until you choose Relogin or Start in the Console. Relogin also retries an account that is waiting for its next automatic retry at once.
- An account start failure no longer fails instance startup or rolls back a hot reload: a reload with a broken account configuration **commits**, the old account goes offline, and the new one fails and is handled as above (such a reload used to roll back and keep the old account online). A slow account that does not finish within the grace period is now replaced "old down, then new up" on reload.
- When stopping an account fails to clean up (the old connection cannot be proven closed), only **that account** is marked as failed to start (code `endpoint_cleanup_failed`, no automatic retry, waits for a person) instead of failing the integrity of the whole instance.
- Sending to an account before it is online fails immediately (`not_sent`); nothing is queued.
- `zhin start --once` is a start-up check: after the grace period it waits at most 30 more seconds until every account's first start attempt has an outcome; it then exits non-zero when an enabled account is `failed` (waiting for a person) or `retrying` (its first attempt failed), with `stderr` leading with the first failed account's redacted error and naming every failed account (for example `zhin: connect ECONNREFUSED 127.0.0.1:1 [napcat/main network, retrying]`). Accounts still `starting` or waiting for an interactive login (`awaiting_assist`) are not failures.

The details of `GET /api/system/readiness` include `endpoints[]` (each account's `phase`, `attempt`, `failure` and `nextRetryAt`) for troubleshooting only; they never decide readiness. `phase` is `pending`, `starting`, `online`, `reconnecting`, `offline`, `retrying` (failed, automatic retry scheduled) or `failed` (waiting for a person). The Console's connection list adds `awaiting_assist`: the account is waiting for you to complete a login challenge.

The gateway's `gateway.readyTimeout` (60 seconds by default) bounds instance readiness only and no longer covers account login time: however long a QR code or device lock waits, the gateway does not treat the instance start as timed out or restart it.

`GET /api/system/readiness` returns generation, check time, component reasons and remediation, which requires the `status.view` permission. It respects custom `http.base`. The CLI consumes that same report:

```bash
# Inject a Console API token with status.view through ZHIN_CONSOLE_TOKEN.
zhin doctor --live http://127.0.0.1:8068 --json
# For http.base=/control:
zhin doctor --live http://127.0.0.1:8068/control --json
```

Exit status is 0 when ready and 1 for non-readiness, authentication or request failures. These checks make no external network calls: database `initialized` is not a live SQL test, endpoint readiness requires admission and a locally observed `transportState` of `open`; disconnecting, reconnecting and unobserved transports are not ready, and agent `binding_configured` is not provider credential validation. Real platform delivery still requires separate acceptance evidence. Upgrade the CLI to a version exposing `/pub/ready` before using the updated Kubernetes readiness probe.

`http.token` is a **bootstrap token**, not a long-lived credential: while the database has no owner, anyone holding it can create the first owner; once an owner exists it is refused on every endpoint. In production set it to a random value and [create the first owner](#first-owner) before opening the port; then sign in with accounts. Give read-only observers a `viewer` account and automation an API token. Platform Webhooks and reverse WebSockets keep their own signing secrets or `access_token`; a Console credential cannot replace them.

## 3. Copy-ready deployment templates

### Official image {#official-image}

`ghcr.io/zhinjs/zhin` (linux/amd64, linux/arm64; tagged with the zhin.js version, `major.minor` and `latest`) is a Zhin project with its dependencies installed that lives in the `/app` volume: the first start copies the image's project into the volume, and every later start runs the project in the volume, so plugins, adapters and configuration changed in the Console survive restarts and image upgrades. You can also mount your own project at `/app` (its dependencies are installed when `node_modules` is missing).

```bash
docker run -d --name zhin -p 127.0.0.1:8068:8068 -v zhin:/app \
  -e ZHIN_OWNER_PASSWORD='at least 10 characters' ghcr.io/zhinjs/zhin
```

`ZHIN_OWNER_PASSWORD` (in production use `ZHIN_OWNER_PASSWORD_FILE` with a mounted secret file: a container variable stays visible in `docker inspect`) creates the owner `ZHIN_OWNER` (default `admin`) before the port opens and is ignored once an owner exists; set `HTTP_TOKEN` instead to finish setup in the Console. Without either and without an owner the container refuses to start. Kubernetes, clusters and every variable: [deploy/image/README.md](https://github.com/zhinjs/zhin/blob/main/deploy/image/README.md).

The image runs the scaffold's default project; to pin dependency versions, use private packages or your own build steps, build from your project with the templates below.

### Building from your project

The templates build a traceable image from your project and lockfile. Ensure `package.json` has `build` and `start` scripts, and set `http.host` to `0.0.0.0` inside containers; keep the public edge behind TLS.

### Docker Compose

Download the <a href="/deploy/production/Dockerfile" download>Dockerfile</a>, <a href="/deploy/production/docker-compose.yml" download>docker-compose.yml</a>, <a href="/deploy/production/dockerignore.txt" download=".dockerignore">.dockerignore</a>, and <a href="/deploy/production/env.example.txt" download=".env.example">.env.example</a> into the project root. The last two links use the standard dotfile names when saving:

```bash
cp .env.example .env
# Edit .env and replace at least HTTP_TOKEN (a random value, e.g. openssl rand -hex 32).
docker compose config
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:8068/pub/health
# First deployment: create the Console owner (the port is bound to 127.0.0.1, so nobody else can reach it yet)
printf '%s\n' "$OWNER_PASSWORD" | docker compose exec -T zhin ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

The image's `CMD` is `pnpm start`, the foreground `zhin start --foreground --mode production --no-watch`: the container's main process is the management gateway, which supervises and restarts the instance. Compose injects Provider, Adapter, and other secrets from `.env`, while requiring `HTTP_TOKEN`. It runs as non-root with a read-only root filesystem. Only `data/`, `.zhin/`, and the temporary directory are writable, and both state directories use named volumes. Database-consistent backups are still required.

Because the project directory is read-only, changing configuration or installing plugins from the Console or the CLI fails. Change the project and rebuild the image; to install plugins on a running deployment use the [official image](#official-image), whose whole project lives in a writable volume. The systemd template likewise allows writes only to `.zhin/` and `data/`, so change configuration and plugins outside the service.

::: tip Using ICQQ / iPad WeChat (private packages)
The template Dockerfile installs dependencies from `package.json` and the lockfile alone, so `@icqqjs/*` / `@wchats/*` fail to install where the build has no private-registry token. Run [`zhin vendor`](../cli/index.md#vendor) on a machine with the token to pack them into `vendor/`, then add one line after `COPY … package.json pnpm-lock.yaml ./` in the Dockerfile:

```dockerfile
COPY --chown=node:node vendor ./vendor
```

Neither the image build nor the customer's server needs the token any more.
:::

### systemd

Download <a href="/deploy/production/zhin@.service" download>zhin@.service</a>. The Linux username is the instance name and the project lives at `/srv/zhin/<user>`:

```bash
sudo install -m 0644 zhin@.service /etc/systemd/system/zhin@.service
sudo install -d -o zhin -g zhin /srv/zhin/zhin/.zhin /srv/zhin/zhin/data
sudo install -m 0600 -o zhin -g zhin .env /srv/zhin/zhin/.env
sudo systemctl daemon-reload
sudo systemctl enable --now zhin@zhin
sudo systemctl status zhin@zhin
journalctl -u zhin@zhin -f
```

Place the project in `/srv/zhin/zhin`, prepare a local `.env` containing `HTTP_TOKEN`, and ensure `pnpm` is in the unit's PATH. The unit's `ExecStart` is `pnpm start`, so the project's `start` script must run in the foreground (scaffolded projects use `zhin start --foreground --mode production --no-watch`); a bare `zhin start` detaches and systemd treats the service as exited. After the first start, create the owner as the same system user as the gateway (over the local control socket):

```bash
cd /srv/zhin/zhin
printf '%s\n' "$OWNER_PASSWORD" | sudo -u zhin ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

 The unit requires that secret file, allows writes only to `.zhin/` and `data/`, and limits restart storms to five attempts in 120 seconds.

### Kubernetes

Download <a href="/deploy/production/kubernetes/resources.yaml" download>resources.yaml</a> and <a href="/deploy/production/kubernetes/kustomization.yaml" download>kustomization.yaml</a> into one directory. Build and push the Dockerfile first, then change `newName` and `newTag`:

```bash
kubectl create secret generic zhin-secrets \
  --from-env-file=.env
kubectl kustomize ./kubernetes
kubectl apply -k ./kubernetes
kubectl rollout status deployment/zhin
kubectl port-forward service/zhin 8068:8068
```

The image keeps your project's own `zhin.config.yml`, while the Secret projects the complete `.env`, so the template does not drop Provider or Adapter keys. Recreate the Secret and roll the Deployment after changing secrets. The template deliberately uses one replica and `Recreate`: default SQLite, file-backed state under `.zhin/`, and `ReadWriteOnce` volumes are not multi-writer systems. Before scaling horizontally, move to a shared database and make sure each file-backed state has a single writer. `/pub/health` is only a process probe; use Console acceptance for business readiness. After the first deployment, create the owner before exposing the Service:

```bash
printf '%s\n' "$OWNER_PASSWORD" | kubectl exec -i deploy/zhin -- ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

### Process time zone (`TZ`) {#timezone}

The image is based on `node:*-slim`, and `.env.example` and Compose default to `TZ=UTC`; systemd and Kubernetes keep the host's or container's system zone (usually UTC in Kubernetes too). The following features have no time-zone setting of their own and take "today" in the **process zone** (`TZ`, else the system zone):

- the lottery plugin (`@zhin.js/plugin-lottery`): the daily report date, the `predict_date` of pending predictions and the "already recommended today" check;
- the Agent: the daily notes file `data/memory/global/<YYYY-MM-DD>.md`, when the daily affinity gain cap resets, and the run time shown by `schedule_add` for one-off jobs;
- the process monitor's tracking start date, RSS preview item times, the Bilibili `bili-login` expiry date and the GitHub `whoami` binding time.

In a UTC process, 00:00–08:00 in Beijing still counts as the previous day. For users in UTC+8, set `TZ=Asia/Shanghai` in `.env` (systemd reads it through `EnvironmentFile`, Kubernetes injects it with the Secret) and restart. Node.js ships full time-zone data, so the `slim` image needs no `tzdata` package. The reminder, ledger, answers, earthquake and calendar plugins take the day in their own `timezone` setting and ignore `TZ`.

### Creating the first owner {#first-owner}

A new deployment's project database has no Console owner yet. Until it has one, `http.token` (`HTTP_TOKEN` in `.env`) is a **bootstrap token**: anyone who holds it and can reach the Host can create the first owner and, through it, read and write the configuration, `.env`, the database and project files. So:

- **Create the owner before opening the port, the reverse proxy or a public ingress.** Once an owner exists the bootstrap token is refused on every endpoint and everyone signs in with an account; automation uses API tokens issued by an account (`ZHIN_CONSOLE_TOKEN`).
- Use a random bootstrap token, never a fixed value from an example or a document, and never publish it.
- A Host without `http.token` is open to anyone who can reach it until setup; production must set one.

Pick one of two ways:

1. **Command line** (recommended on servers and in containers): run `zhin console init` in the project directory as the same system user as the service (the commands with each template above). While the gateway runs, the command goes to it over the local control socket `.zhin/gateway.sock`; without one it writes the project database directly, so it can also run before the first start. All flags: [CLI reference](../cli/index.md#console).
2. **Console wizard**: only while the Host is reachable locally, for example through `ssh -L 8068:127.0.0.1:8068 <server>` or `kubectl port-forward`; open the Console with the setup link `zhin start` prints or with `HTTP_TOKEN`. See [Setup and onboarding](../console/onboarding.md).

Afterwards `zhin console init --status` reports setup as done. Add other people with `zhin console user create <username> --role viewer|operator|admin` or in the Console's Access pages; reset a forgotten password with `zhin console user passwd <username>`.

## 4. Process supervision

```bash
# Container or external supervisor: foreground, logs on stdout (this is pnpm start)
zhin start --foreground --mode production --no-watch

# Bare metal without a process manager: background gateway
zhin start --mode production --no-watch
zhin status          # gateway and instance state; exit code 3 when not running
zhin logs -f         # instance logs
zhin stop

# Start on boot: generate and install a service for this system (--user: user-level systemd on Linux)
zhin service install --user
zhin service status --user
zhin service stop --user    # stays stopped; zhin service start starts it again
```

On macOS, use the same commands without `--user` (launchd). `zhin service install` is the one recommended way to run the bot as a service: the file is generated on the spot with the current absolute `node` and project CLI paths and restarts the gateway only after a failure; see the [CLI reference](../cli/index.md#service). Keep one restart owner: with systemd, launchd, or Kubernetes, let the external supervisor own a foreground gateway (`--foreground`). Use the background `zhin start` only for a directly managed bare-metal process.

An instance started with `--no-watch` watches no files and does not analyze the imports of the modules it loads at startup; the first explicit reload (for example an Agent self-change) analyzes them once and keeps the graph current from then on. A `.tsx` file in the project keeps the tsx loader resident in the instance; if memory is tight, see [Commands · what a `.tsx` file costs in memory](../authoring/commands.md). Neither the instance nor the gateway loads the scaffold wizard (`create-zhin-app/wizard`) at startup; the gateway loads it on demand the first time the Console uses a plugin check, the official plugin candidates or the Console setup, and it then stays resident until the process exits. This is by design: it costs nothing until used, and a later use does not load it again.

Advanced: in an existing PM2 setup, create the project with `create-zhin-app --with pm2` (adds `ecosystem.config.cjs` and `pm2:*` scripts); Docker is covered by the templates above.

The gateway (ADR 0054) is long-lived and supervises the instance: Console restarts, dependency changes and instance crashes are handled by restarting the instance inside the gateway; after a crash storm the instance stays `crashed` while the gateway stays online (the Console shows the logs and can start it again). To be notified when that happens, configure [crash and offline alerts](#alerts). The gateway exits with code 0 on SIGTERM / `zhin stop` and non-zero when it fails to start; an external supervisor only needs to restart it after an abnormal exit. Exit codes and a systemd example: [zhin start](../cli/runtime.md#exit-codes).

## 5. Durable state and backup

| State | Default location or authority | Backup requirement |
| --- | --- | --- |
| Primary database | `.zhin/data.sqlite` or configured backend | Database-consistent snapshot |
| Console account store | `.zhin/gateway.db` (with `-wal` / `-shm`, `0600`): Console users, roles, sessions, API tokens and audit ([ADR 0059](../../adr/0059-gateway-storage-isolation.md), Chinese) | **Back it up separately for every dialect**: `pg_dump` / `mysqldump` do not contain Console accounts. While the gateway runs use SQLite's online backup (`sqlite3 .zhin/gateway.db ".backup …"`), or copy it with its `-wal` file while stopped |
| Multi-Agent collaboration Journal | `engagement_events` table in the main database | Restored from the same snapshot as the main database; copy the full append-only data |
| Scheduled jobs | `data/schedule-jobs.json` | Save with config, timezone, and Endpoint targets |
| Runtime-private state | `.zhin/` | Select by feature; never expose through Agent file tools |
| Secrets | Secret manager / environment injection | Rotate separately; exclude from normal backup archives |

Use a database snapshot or stop writes before copying SQLite. Without the `sqlite3` command, Node can make an online backup while the bot runs:

```bash
mkdir -p backup
for db in data.sqlite gateway.db; do
  node -e "const{DatabaseSync,backup}=require('node:sqlite');const[,src,dest]=process.argv;backup(new DatabaseSync(src,{readOnly:true}),dest)" ".zhin/$db" "backup/$db"
done
```

Use the native backup tool for external databases and rehearse restoration regularly.

**Persist `.zhin/`** (container volume, Kubernetes PVC). The marker table `zhin_gateway_store` in the project database records the id of gateway.db: if gateway.db is lost the Console stays closed instead of reopening setup — restore a backup or run `zhin console init --reset-store`; redis / memory projects have no marker and rely on `.zhin/` alone. losing `.zhin/gateway.db` loses every Console account, session, token and audit entry; losing `.zhin/keys/` makes account and model credentials undecryptable. When upgrading to a release with ADR 0059, the gateway's first start moves the Console account tables an earlier version kept in the project database into `gateway.db`; Console sign-in answers 503 until it finishes — see the [upgrade notes](../migrations/gateway-storage.md). Before downgrading run `zhin console migrate --revert`.

To use the Console SQL editor on PostgreSQL / MySQL, create the restricted account with `zhin db console-role` (`--print-sql` for a DBA when a managed database does not let the main account create accounts) and allow it to log in only from the instance's host (`pg_hba.conf`, MySQL account host); see [configuration: `database.console`](../configuration/index.md#database-console).

### Moving to another machine {#move-host}

Accounts, conversations and configuration all live in the project directory, so move the whole directory. The archive contains `.env` and the Console accounts: treat it as a secret and delete it afterwards:

```bash
# Old machine, inside the project
npx zhin stop
tar --exclude=node_modules -czf ../my-bot.tgz .

# New machine, with a Node version that meets the requirement above
mkdir my-bot && tar -xzf my-bot.tgz -C my-bot && cd my-bot
pnpm install --frozen-lockfile
npx zhin start
```

- Never run both copies at once: the same platform account would be kicked off repeatedly and the data would diverge.
- If you installed the boot service, remove it on the old machine first: `npx zhin service uninstall --user` on Linux, without `--user` on macOS; on Windows also run the commands it prints. Install it again on the new machine.
- With an external database, migrate it separately or let the new machine reach the old one.

## 6. Monitoring and alerts

Monitor the HTTP probe, restart count, Endpoint health, SSE recovery gaps, error rate, database capacity, collaborations (Engagements) frozen and waiting for a human, and Agent failure/cancellation ratio. The gateway can push instance crashes, account state and memory to you directly; see below.

### Crash and offline alerts {#alerts}

The gateway notifies the person who runs the deployment when the instance crashes or an account goes offline, so the bot's users are not the first to notice. Configure `gateway.alerts` in `zhin.config.yml` with at least one channel:

```yaml
gateway:
  alerts:
    name: Customer A bot         # deployment label in every alert; default: the project directory name
    channels:
      # WeCom group bot; keep the key in .env: ALERT_WECOM_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…
      - type: webhook
        format: wecom
        url: ${ALERT_WECOM_URL}
      # another account of this instance messages you (cannot report crashes, see below)
      - type: bot
        adapter: telegram
        endpoint: ops            # sending account, not one of the watched ones
        to: "123456789"          # your chat id
```

Then run `zhin alert test`: every channel gets a test notification and the command lists each result (needs a running gateway; it re-reads `gateway.alerts` first).

**What is reported** (`events`, all on by default):

| Event | When |
| --- | --- |
| `crash` | The instance exited unexpectedly and the gateway restarted it: one alert once it is back (crashes within the cooldown are folded, with the last log lines). A crash storm that stops the restarts (`crashed`), or a crash not recovered within `downAfter` (default 300 s), is reported at once as critical Also one alert per [plugin that failed to start](#plugin-quarantine) while the bot runs without it |
| `offline` | An account stays not online longer than `offlineAfter` (default 120 s): dropped, kicked, login expired, waiting for a QR scan, or never came up after a start. A short reconnect is not reported |
| `memory` | Above [`gateway.memoryAlert`](./memory.md) |
| `recovery` | Something that was alerted is back: the instance runs again, the account is online, memory dropped |

Stopping or restarting the instance from the Console or with `zhin stop` / `zhin restart` is never reported, nor is an account stopped in the Console. The same thing is reported at most once per `cooldown` (default 600 s).

**Channels**:

- `type: webhook` is sent by the gateway itself, so it works while the instance is down. `format` picks the body: `json` (generic: `kind`, `level`, `project`, `title`, `text`, `details` …), `wecom` (WeCom group bot), `dingtalk` (set `secret` when signing is on; with keyword security put the keyword in `name`), `feishu` (optional `secret`), `serverchan` (ServerChan, to WeChat), `bark` (iOS; critical alerts are time-sensitive), `slack`, `discord`. Use `headers` when a `json` receiver needs authentication.
- `type: bot` is sent by the running instance through the named account along the regular send chain, so any adapter works (QQ, Telegram, the email adapter for e-mail …). It cannot send while the instance is down or when that account is the one offline: configure a webhook as well.

Webhook URLs usually carry the receiver's key: write `${VARIABLE}` and keep it in `.env`; it expands like `http.*`, and the Console masks `url`, `secret` and `headers` as secrets. A failed delivery is only logged by the gateway (`gateway_alert_failed`, without the URL) and never affects the instance. Changes to `gateway.alerts` need no restart: they apply within a minute (and before every instance start or restart). All fields: [configuration reference](../configuration/generated.md).

### Plugins that fail to start {#plugin-quarantine}

When a plugin fails to start, the bot starts without it; other plugins and accounts are unaffected. `zhin status`, the Console, the [health endpoint](#instance-health) and alerts name the plugin and the reason, and `zhin logs` has the full stack. Run `zhin restart` once it is fixed, or `zhin disable <instance>` when you no longer need it.

Without a moderation or authorization plugin the bot would let through what should be stopped, so such plugins must be declared as required. The official content moderation plugin already is; list others by instance name in `zhin.config.yml`, and the whole start fails when one of them does:

```yaml
required_plugins:
  - my-guard
```

An error that cannot be traced to one plugin, or a declared package that is not installed, still fails the whole start. An install, update or enable that keeps a plugin from starting is rolled back. `--standalone`, `--once` and starts with an unfinished migration of old configuration never leave a plugin out.

### Health details {#instance-health}

`GET /api/gateway/health` (a custom `http.base` applies) is answered by the gateway itself, so it also works while the instance is down. It is meant for monitoring and for control planes that poll many deployments, and needs an API token with `status.view` (`Authorization: Bearer …`):

```bash
curl -H "Authorization: Bearer $ZHIN_CONSOLE_TOKEN" http://127.0.0.1:8068/api/gateway/health
```

It returns `{ success, data }`; `data.status` is the verdict:

| `status` | HTTP | Meaning |
| --- | --- | --- |
| `ok` | 200 | The instance runs, every account is online (or stopped in the Console), memory is below `gateway.memoryAlert` |
| `degraded` | 200 | The instance runs, but an account has not been online for `gateway.alerts.offlineAfter` (default 120 s), the memory alert is raised, or a [plugin failed to start](#plugin-quarantine) |
| `down` | 503 | The instance does not run: crashed, restarting, starting, or stopped on purpose |

The rules are those of [crash and offline alerts](#alerts): a short reconnect is not offline, and memory counts only once it stays above the threshold. `data.problems` lists the causes (`instance_not_running`, `endpoint_offline`, `memory_high`, `plugin_quarantined`), `data.instance` the process (PID, uptime, recent restarts, last failure without its log lines), `data.endpoints` the accounts (adapter, name, `phase`, `offlineSince`) and `data.memory` the latest sample (RSS, heap, peak, threshold). `endpoints` is `null` while the instance does not run or has not reported yet. `/pub/health` stays the liveness probe and `/pub/ready` the readiness probe; neither needs a token or shows accounts.

Alerts need the gateway: when the gateway itself or the whole machine is down, an external probe (`/pub/health`, or an uptime service) still has to notice. `--standalone` and `--once` send no alerts.

Memory: what the instance's resident memory consists of, the measuring script and the V8 options to tune (`--max-semi-space-size`, `--max-old-space-size`) are in [Memory usage and measurement](./memory.md).

In the foreground the instance logs go to stdout and `.zhin/logs/instance.log`; in the background the gateway's own output goes to `.zhin/logs/gateway.log` and the instance logs to `.zhin/logs/instance.log`, rotated past 10 MiB (5 files kept). Include Endpoint, Project, runtimeId, or runId in alerts instead of forwarding only an error string.

### Instance log masking {#log-masking}

The gateway masks every instance stdout / stderr line as it captures it, before the line reaches the in-memory buffer, `.zhin/logs/instance.log`, the foreground echo and the Console (`gateway.instance.logs`, readable with `status.view`). Plugins need no changes. Covered forms (key names are case-insensitive; snake_case, kebab-case and camelCase are all recognized):

- `token=…`, `token: …`, `--token=…`, `--token …`, `BOT_TOKEN="…"`;
- JSON / object keys: `{"token":"…"}`, `{"appSecret":"…"}`, `{"apiKey":"…"}`, `{"access_token":"…"}`, and escaped `{\"token\":\"…\"}`;
- `Authorization: Bearer|Basic|Token …` (the scheme is kept, only the credential is hidden), `X-Api-Key: …`, a bare `Bearer …`, and a whole `Cookie: …` header;
- URL query parameters: `?access_token=…`, `&key=…`, `&secret=…`, `&sign=…`, `&signature=…`;
- a key/value pair alone on its line (YAML, `.env`, `APP_SECRET = abc def`): the value runs to the end of the line; an object or array value is replaced whole;
- a value that spans lines (`credentials: {`, `'set-cookie': [`, a YAML `password: |`, `credentials:` alone on its line, a string continued with `'…' +`): each following line indented deeper than the key becomes `[redacted]`;
- Chinese key names (`密码`, `口令`, `令牌`, `密钥`, `秘钥`, `私钥`, `验证码`) and the full-width colon `：`;
- the key-independent shapes `redactSecretText()` masks: URL userinfo passwords (`postgres://admin:…@db`), JWTs, `sk-…` / `ghp_…` / `AKIA…` / `AIza…`, PEM blocks and Telegram `/bot<id>:<token>` paths.

The gateway captures instance logs line by line, so PEM blocks are masked differently here than by `redactSecretText()` (which masks a multi-line PEM block of any label within one text whole): a block that is whole on one line is masked with its body; across lines only the lines of a `… PRIVATE KEY` block are masked, while the body lines of other PEM blocks such as certificates are kept as is.

`key` is masked only as a whole key name (`key=…`) or in compounds such as `apiKey` / `api_key` / `appKey` / `secret_key` / `EncodingAESKey` / `encrypt_key`; text such as `monkey: banana42`, `cacheKey` or `max_tokens` is left alone. Masked values become `[redacted]`. The rules come from `maskLogSecrets()` in `@zhin.js/logger`; transports with `maskSensitive` enabled (such as `FileTransport`) use the same rules, and `ConsoleTransport` still does not mask by default.

Browsing the `SystemLog` table on the Console database page (`db:select`, which needs only `ops.database.read`) applies the same rules without changing the stored rows. When you filter or sort by `message` / `name` / `source`, older rows that still hold an unmasked secret are left out of the results and the count, so a filter cannot be used to guess the value. Accounts that can run raw SQL (`ops.database.schema`) still read the stored text.

Rows the instance writes to the `SystemLog` table of the project database (the Console log page, `GET /api/logs`) are masked with the same rules before they are stored. They are masked again when read, so rows stored before the upgrade do not show their original values on the log page either, and keyword search matches the masked text only. Those older rows stay unmasked in the database until `log.maxDays` (7 days by default) removes them, or until you clear the logs on that page.

Masking is a safety net: it matches common forms and cannot recognize a secret in an arbitrary format (for example a bare string without a key name), and log paths outside the gateway (`--standalone`, an external collector reading the process output directly) do not pass through it. Plugins still **must not** write secrets, tokens or user credentials to logs. The deprecated `runSupervisedInstance` foreground inherit mode (the instance writes straight to the terminal), `--standalone` mode, and any `instance.log.*` written before the upgrade are not masked.

## 7. Release and rollback

1. Pause ingress that creates new side effects while keeping read-only probes.
2. Back up the database (including `engagement_events`), scheduled jobs, configuration, and lockfile.
3. Install locked dependencies, then run doctor, tests, and one-shot startup.
4. Start production and complete [Console acceptance](/en/console/#standard-acceptance-run).
5. Observe one full business window before expiring the previous version and backup.

Rollback restores code, lockfile, configuration, and data from one checkpoint. If the new version wrote a new schema or external side effect, never downgrade packages alone; follow the migration's data recovery plan.

## Incident order

1. Is `/pub/health` reachable?
2. Does Home show the expected Host and version?
3. Is the Endpoint online and receiving inbox events?
4. Did the current generation publish the required capability?
5. Did the Database (including `engagement_events`) and SSE history recover from one authority?

See [Version compatibility and migration](./upgrades) and the [Console guide](/en/console/).

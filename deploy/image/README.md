# Official Zhin image

`ghcr.io/zhinjs/zhin` is a ready-to-run Zhin project for Docker, Compose and Kubernetes
(linux/amd64, linux/arm64). Tags follow the zhin.js release it was built with: `1.11.20`, `1.11`,
`latest`.

- **Everything lives in `/app`.** The first start copies the project baked into the image
  (`create-zhin-app` defaults, dependencies installed) into the `/app` volume. Every later start
  runs the project in the volume, so plugins, adapters and configuration you change in the Console
  survive restarts and image upgrades. Mount your own project at `/app` instead and it is used as
  is (its dependencies are installed when `node_modules` is missing; `NODE_ENV=production`, so
  `@zhin.js/cli` and `typescript` must be in `dependencies`, not `devDependencies`).
- **Main process:** `zhin start --foreground --mode production --no-watch` under `tini`: the
  management gateway, which serves the Console and supervises the bot instance (restarts it on
  crashes). Runs as `node` (uid 1000) and works with a read-only root filesystem (`/app` and `/tmp`
  writable).
- **Port:** 8068 (`http.host: 0.0.0.0` inside the container). Put TLS in front of it.

## Run

```bash
printf '%s' 'at least 10 characters' > owner-password && chmod 600 owner-password
docker run -d --name zhin --restart unless-stopped \
  -p 127.0.0.1:8068:8068 -v zhin:/app \
  -v "$PWD/owner-password:/run/secrets/owner-password:ro" \
  -e ZHIN_OWNER_PASSWORD_FILE=/run/secrets/owner-password \
  ghcr.io/zhinjs/zhin
```

(`-e ZHIN_OWNER_PASSWORD=…` works too, for a quick try: the gateway and the bot never get it, but
it stays in the container's configuration, where `docker inspect` and `docker exec` processes see
it.)

Then open the Console (`https://console.zhin.dev/?apiBaseUrl=…` with your public address, or your
own Console) and sign in as `admin`.

| Variable | |
| --- | --- |
| `ZHIN_OWNER_PASSWORD_FILE` / `ZHIN_OWNER_PASSWORD` | Creates the Console owner before the port opens, while there is none. Removed from the environment of the gateway and the bot (PID 1 included). Prefer the file. |
| `ZHIN_OWNER` | Owner user name (default `admin`). |
| `HTTP_TOKEN` | Bootstrap token instead of the owner password: finish setup in the Console with it. Only valid until the first owner exists. |
| `ZHIN_SKIP_INSTALL=1` | Do not install the dependencies of a mounted project without `node_modules`. |
| `TZ` | Process time zone (default `UTC`). |
| Provider / adapter keys | Any variable your `zhin.config.yml` references as `${NAME}`. |

Without an owner, an owner password and `HTTP_TOKEN`, the container refuses to start: nobody
could finish the setup. It also refuses to start when it cannot read the Console setup state (for
example while a configured external database is not reachable yet) and retries on the next start.

Other commands run in `/app`:

```bash
docker exec zhin zhin-entrypoint zhin status       # the project's zhin CLI
docker exec zhin zhin-entrypoint zhin alert test
```

## Health

| Path | Auth | Use |
| --- | --- | --- |
| `GET /pub/health` | none | Liveness: the gateway answers (also while the instance is down, so the Console stays reachable). The image's `HEALTHCHECK` uses it. |
| `GET /pub/ready` | none | Runtime readiness: 200 once the bot instance is ready, 503 before. |
| `GET /api/gateway/health` | API token with `status.view` | Deployment health for monitoring and control planes: `ok` / `degraded` / `down`, the instance process, every bot account's state and memory. Same rules as `gateway.alerts`. |

See [production guide › health details](../../docs/en/operations/production.md#instance-health)
and [crash and offline alerts](../../docs/en/operations/production.md#alerts) (`gateway.alerts`,
pushed by the gateway itself).

## Docker Swarm

[`swarm-stack.yml`](swarm-stack.yml) runs one deployment as a stack: one replica pinned by a node
label to the node that holds its volume, the owner password as a Swarm secret
(`ZHIN_OWNER_PASSWORD_FILE`), `stop-first` updates so two processes never share the project.
Small nodes work: the default project with no accounts idles at about 235 MB RSS (gateway ~95 MB +
instance ~140 MB, measured on 1.11.19; each account and the AI add more). Cap it with the memory
limit and add swap on 512 MB machines.

## Kubernetes and clusters

A Zhin deployment is stateful (project, database, bot login state), so it always runs as **one**
replica with its own volume; a cluster runs many deployments spread over its nodes.
[`kubernetes.yaml`](kubernetes.yaml) is a StatefulSet for one deployment: copy it per bot or
customer. With a replicated storage class (Longhorn, Ceph, cloud block storage) a deployment
restarts on another node when its node fails; login state moves with the volume.

Probe `/pub/health` for liveness and readiness (it keeps the Console reachable while the instance
is down) and watch the instance with `/api/gateway/health` or `gateway.alerts`.

## Upgrades

A new image upgrades Node.js and the tools in the image; the project in `/app` keeps its own
dependency versions. The Console's version check shows when Zhin itself has updates; review them
with `docker exec zhin zhin-entrypoint zhin migrate --dry-run`, apply them, then restart the
container.

## Building

```bash
docker build -t zhin deploy/image
# pin the scaffold release, or use a registry mirror for the base image
docker build -t zhin --build-arg CREATE_ZHIN_VERSION=1.3.18 --build-arg BASE_IMAGE=node:24-bookworm-slim deploy/image
```

`.github/workflows/image.yml` builds and smoke-tests the image on pull requests that touch this
directory and pushes it to GHCR after each release.

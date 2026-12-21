# Zhin.js Docker deployment

There are two supported ways to run Zhin in a container:

1. **The official image** `ghcr.io/zhinjs/zhin` (linux/amd64, linux/arm64), built from
   [`deploy/image`](deploy/image/README.md): a ready-to-run Zhin project that lives in the `/app`
   volume. Plugins, adapters and configuration changed in the Console persist in the volume.
   Suits quick starts, many small deployments and Kubernetes clusters.

   ```bash
   docker run -d --name zhin -p 127.0.0.1:8068:8068 -v zhin:/app \
     -e ZHIN_OWNER_PASSWORD='at least 10 characters' ghcr.io/zhinjs/zhin
   ```

   Image tags follow the zhin.js release (`1.11.20`, `1.11`, `latest`). Images pushed to this
   path before the `deploy/image` build (with their own custom entrypoint) are unsupported.

2. **Project-built, lockfile-pinned templates**, for projects with their own code, pinned
   dependencies or private packages:

- [中文生产部署指南](docs/operations/production.md)
- [English production guide](docs/en/operations/production.md)
- [Downloadable Docker Compose, systemd, and Kubernetes templates](docs/public/deploy/production/)

The templates build your Bot project with `pnpm install --frozen-lockfile`, run
the canonical `pnpm start` script in the foreground (`zhin start --foreground
--mode production --no-watch`: the container's main process is the management
gateway, which supervises the bot instance), persist `data/` and `.zhin/`, bind
the local Compose port to loopback, and expose `/pub/health` for process probes.

On the first deployment, create the Console owner before you expose the port.
`HTTP_TOKEN` is only a bootstrap token: it can create the first owner and is
refused everywhere once an owner exists. Use a random value and run, for example:

```bash
printf '%s\n' "$OWNER_PASSWORD" | docker compose exec -T zhin ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

See "Creating the first owner" in the production guide for the systemd and
Kubernetes variants. Run `pnpm check:deployment-templates` in this repository to
validate their contract.

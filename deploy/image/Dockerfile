# syntax=docker/dockerfile:1
#
# Official Zhin image: a ready-to-run Zhin project that lives in the /app volume.
#
# The first start copies the project baked into the image (create-zhin-app defaults, dependencies
# installed) into /app; every later start runs whatever is in /app, so plugins, adapters and
# configuration added through the Console survive restarts and image upgrades. A project mounted at
# /app (with its package.json) is used as is; its dependencies are installed when node_modules is
# missing.
#
# The container's main process is `zhin start --foreground --mode production --no-watch`: the
# management gateway, which supervises the bot instance. Probes: /pub/health (liveness),
# /pub/ready (runtime readiness), GET /api/gateway/health with a status.view token (process,
# accounts, memory). See deploy/image/README.md.

# Base image; point it at a registry mirror if Docker Hub is slow where you build.
ARG BASE_IMAGE=node:24-bookworm-slim

FROM ${BASE_IMAGE} AS base
ARG PNPM_VERSION=9.0.2
ENV COREPACK_HOME=/usr/local/share/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable \
  && corepack prepare "pnpm@${PNPM_VERSION}" --activate \
  && chmod -R a+rX "$COREPACK_HOME"

FROM base AS project
# create-zhin-app release that scaffolds the project; its zhin.js range decides the Zhin version.
ARG CREATE_ZHIN_VERSION=latest
WORKDIR /build
# Built where it runs (/app), so pnpm's recorded paths stay valid after the copy on first start.
RUN pnpm dlx "create-zhin-app@${CREATE_ZHIN_VERSION}" app --yes --skip-install \
  && rm -rf /app && mv /build/app /app
WORKDIR /app
COPY prepare-project.mjs /tmp/prepare-project.mjs
RUN node /tmp/prepare-project.mjs /app \
  && pnpm install --prod --store-dir /app/.pnpm-store \
  && rm -rf /app/.pnpm-store /tmp/prepare-project.mjs \
  && node -e "process.stdout.write(require('/app/node_modules/zhin.js/package.json').version)" > /app/.zhin-image-version

FROM base AS runtime
LABEL org.opencontainers.image.title="zhin" \
      org.opencontainers.image.description="Zhin.js chatbot framework: management gateway + supervised bot instance" \
      org.opencontainers.image.source="https://github.com/zhinjs/zhin" \
      org.opencontainers.image.licenses="MIT"
COPY --from=project --chown=node:node /app /opt/zhin/project
COPY --chmod=0755 entrypoint.sh /usr/local/bin/zhin-entrypoint
RUN mkdir -p /app && chown node:node /app
ENV NODE_ENV=production \
    TZ=UTC \
    ZHIN_PROJECT_DIR=/app \
    npm_config_store_dir=/app/.pnpm-store \
    XDG_CACHE_HOME=/tmp/.cache \
    XDG_STATE_HOME=/tmp/.local/state \
    XDG_CONFIG_HOME=/tmp/.config \
    NODE_OPTIONS="--max-semi-space-size=2"
WORKDIR /app
USER node
VOLUME ["/app"]
EXPOSE 8068
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.ZHIN_HEALTH_PORT || 8068) + '/pub/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
STOPSIGNAL SIGTERM
ENTRYPOINT ["tini", "--", "zhin-entrypoint"]
CMD ["start"]

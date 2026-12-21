#!/bin/sh
# Entrypoint of the official Zhin image (deploy/image/README.md).
#
#   start (default)   seed /app on first start, create the owner if asked, then run
#                     `zhin start --foreground --mode production --no-watch` (extra args appended)
#   zhin <args>       run the project's zhin CLI, e.g. `docker exec … zhin-entrypoint zhin status`
#   <command>         run any other command in /app
#
# Environment:
#   ZHIN_OWNER_PASSWORD / ZHIN_OWNER_PASSWORD_FILE
#                     creates the owner account ZHIN_OWNER (default `admin`) before the port opens,
#                     when the Console has no owner yet. At least 10 characters. Never passed on to
#                     the gateway or the bot.
#   HTTP_TOKEN        bootstrap token, only valid until the first owner exists (finish setup in the
#                     Console with it). Unset: a random one is used for this start and not shown.
#   ZHIN_SKIP_INSTALL=1
#                     do not install dependencies of a mounted project without node_modules.
set -eu

PROJECT="${ZHIN_PROJECT_DIR:-/app}"
TEMPLATE=/opt/zhin/project
ZHIN=./node_modules/.bin/zhin
MIN_PASSWORD_LENGTH=10

log() { echo "[zhin-image] $1" >&2; }
fail() { log "$1"; exit 1; }

cd "$PROJECT"

if [ ! -f package.json ]; then
  # First start on an empty volume (anything already there, e.g. a mounted data/, is kept).
  log "no project in $PROJECT: creating one from the image (zhin.js $(cat "$TEMPLATE/.zhin-image-version" 2>/dev/null || echo '?'))"
  cp -an "$TEMPLATE/." "$PROJECT/" || fail "copying the project into $PROJECT failed: is the volume writable by uid $(id -u)?"
elif [ ! -d node_modules ] && [ "${ZHIN_SKIP_INSTALL:-}" != "1" ]; then
  log "installing the dependencies of the project in $PROJECT"
  if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install; fi
fi

[ -x "$ZHIN" ] || fail "$PROJECT/node_modules/.bin/zhin is missing: the project needs @zhin.js/cli as a dependency."

command="${1:-start}"
[ "$#" -gt 0 ] && shift

case "$command" in
  zhin) exec "$ZHIN" "$@" ;;
  start) ;;
  *) exec "$command" "$@" ;;
esac

if [ -n "${ZHIN_OWNER_PASSWORD_FILE:-}" ]; then
  [ -r "$ZHIN_OWNER_PASSWORD_FILE" ] || fail "ZHIN_OWNER_PASSWORD_FILE ($ZHIN_OWNER_PASSWORD_FILE) is not readable."
  ZHIN_OWNER_PASSWORD=$(cat "$ZHIN_OWNER_PASSWORD_FILE")
fi

setup_status=$("$ZHIN" console init --status --json 2>/dev/null || true)
setup_required=false
if printf '%s\n' "$setup_status" | grep -q '"setupRequired": *true'; then setup_required=true; fi

if [ "$setup_required" = true ] && [ -n "${ZHIN_OWNER_PASSWORD:-}" ]; then
  [ "${#ZHIN_OWNER_PASSWORD}" -ge "$MIN_PASSWORD_LENGTH" ] \
    || fail "ZHIN_OWNER_PASSWORD must be at least $MIN_PASSWORD_LENGTH characters."
  printf '%s\n' "$ZHIN_OWNER_PASSWORD" | "$ZHIN" console init --yes --owner "${ZHIN_OWNER:-admin}" --password-stdin \
    || fail "creating the owner account failed (see above)."
  setup_required=false
fi
# Not needed past this point: keep it out of the gateway and the instance (plugins, Agent tools,
# terminal) environment.
unset ZHIN_OWNER_PASSWORD ZHIN_OWNER_PASSWORD_FILE

if [ -z "${HTTP_TOKEN:-}" ]; then
  if [ "$setup_required" = true ]; then
    fail "the Console has no owner yet: set ZHIN_OWNER_PASSWORD (creates the owner on start) or HTTP_TOKEN (finish setup in the Console)."
  fi
  # An owner exists, so a bootstrap token is refused everywhere anyway; the gateway only needs one
  # to listen on 0.0.0.0 with a project whose config references ${HTTP_TOKEN}.
  HTTP_TOKEN=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))")
fi
export HTTP_TOKEN

exec "$ZHIN" start --foreground --mode production --no-watch "$@"

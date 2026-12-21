#!/bin/sh
# Entrypoint of the official Zhin image (deploy/image/README.md).
#
#   start (default)   seed /app on first start, create the owner if asked, then run
#                     `zhin start --foreground --mode production --no-watch` (extra args appended)
#                     under tini
#   zhin <args>       run the project's zhin CLI, e.g. `docker exec … zhin-entrypoint zhin status`
#   <command>         run any other command in /app
#
# Environment:
#   ZHIN_OWNER_PASSWORD_FILE / ZHIN_OWNER_PASSWORD
#                     creates the owner account ZHIN_OWNER (default `admin`) before the port opens,
#                     when the Console has no owner yet. At least 10 characters. Prefer the _FILE
#                     form: a container variable stays visible to `docker exec` processes, while
#                     the gateway and the bot never get either.
#   HTTP_TOKEN        bootstrap token, only valid until the first owner exists (finish setup in the
#                     Console with it). Unset: a random one is used for this start and not shown.
#   ZHIN_SKIP_INSTALL=1
#                     do not install dependencies of a mounted project without node_modules.
set -eu

PROJECT="${ZHIN_PROJECT_DIR:-/app}"
TEMPLATE=/opt/zhin/project
ZHIN=./node_modules/.bin/zhin
MIN_PASSWORD_LENGTH=10
SEED_TMP=.zhin-image-seed.tmp

log() { echo "[zhin-image] $1" >&2; }
fail() { log "$1"; exit 1; }

cd "$PROJECT"

if [ ! -f package.json ]; then
  # First start on an empty volume (anything already there, e.g. a mounted data/, is kept).
  # Copied next to the project, then moved into place entry by entry (each move is atomic) with
  # package.json last: an interrupted seed leaves no package.json and is finished on the next start.
  log "no project in $PROJECT: creating one from the image (zhin.js $(cat "$TEMPLATE/.zhin-image-version" 2>/dev/null || echo '?'))"
  rm -rf "$SEED_TMP"
  cp -a "$TEMPLATE/." "$SEED_TMP/" || fail "copying the project into $PROJECT failed: is the volume writable by uid $(id -u)?"
  for entry in "$SEED_TMP"/* "$SEED_TMP"/.[!.]* "$SEED_TMP"/..?*; do
    [ -e "$entry" ] || continue
    name=${entry#"$SEED_TMP"/}
    [ "$name" = package.json ] && continue
    [ -e "$name" ] || [ -L "$name" ] || mv "$entry" "$name"
  done
  mv "$SEED_TMP/package.json" package.json
  rm -rf "$SEED_TMP"
elif [ ! -d node_modules ] && [ "${ZHIN_SKIP_INSTALL:-}" != "1" ]; then
  log "installing the dependencies of the project in $PROJECT"
  if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install; fi
fi

command="${1:-start}"
[ "$#" -gt 0 ] && shift

require_cli() {
  [ -x "$ZHIN" ] || fail "$PROJECT/node_modules/.bin/zhin is missing: the project needs @zhin.js/cli in its dependencies (devDependencies are not installed: NODE_ENV=production)."
}

case "$command" in
  zhin) require_cli; exec "$ZHIN" "$@" ;;
  start) require_cli ;;
  *) exec "$command" "$@" ;;
esac

if [ -n "${ZHIN_OWNER_PASSWORD_FILE:-}" ]; then
  [ -r "$ZHIN_OWNER_PASSWORD_FILE" ] || fail "ZHIN_OWNER_PASSWORD_FILE ($ZHIN_OWNER_PASSWORD_FILE) is not readable."
  ZHIN_OWNER_PASSWORD=$(cat "$ZHIN_OWNER_PASSWORD_FILE")
fi

# Fails closed: without a readable setup state we cannot tell whether an owner exists.
if ! setup_status=$("$ZHIN" console init --status --json 2>&1); then
  printf '%s\n' "$setup_status" >&2
  fail "could not read the Console setup state (see above; e.g. the configured database is not reachable yet)."
fi
setup_required=false
if printf '%s\n' "$setup_status" | grep -q '"setupRequired": *true'; then
  setup_required=true
elif ! printf '%s\n' "$setup_status" | grep -q '"setupRequired": *false'; then
  printf '%s\n' "$setup_status" >&2
  fail "unexpected output of zhin console init --status --json (see above)."
fi

if [ "$setup_required" = true ] && [ -n "${ZHIN_OWNER_PASSWORD:-}" ]; then
  [ "${#ZHIN_OWNER_PASSWORD}" -ge "$MIN_PASSWORD_LENGTH" ] \
    || fail "ZHIN_OWNER_PASSWORD must be at least $MIN_PASSWORD_LENGTH characters."
  printf '%s\n' "$ZHIN_OWNER_PASSWORD" | "$ZHIN" console init --yes --owner "${ZHIN_OWNER:-admin}" --password-stdin \
    || fail "creating the owner account failed (see above)."
  setup_required=false
fi

if [ -z "${HTTP_TOKEN:-}" ]; then
  if [ "$setup_required" = true ]; then
    fail "the Console has no owner yet: set ZHIN_OWNER_PASSWORD_FILE / ZHIN_OWNER_PASSWORD (creates the owner on start) or HTTP_TOKEN (finish setup in the Console)."
  fi
  # An owner exists, so a bootstrap token is refused everywhere anyway; the gateway only needs one
  # to listen on 0.0.0.0 with a project whose config references ${HTTP_TOKEN}.
  HTTP_TOKEN=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))")
fi
export HTTP_TOKEN

# tini becomes PID 1 here (this shell is replaced), with the password variables removed: /proc/1/environ
# and everything it starts (gateway, instance, plugins, terminal) never see them.
exec env -u ZHIN_OWNER_PASSWORD -u ZHIN_OWNER_PASSWORD_FILE tini -- "$ZHIN" start --foreground --mode production --no-watch "$@"

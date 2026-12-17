#!/usr/bin/env bash
# Aavanto: restore a deploy/backup.sh file on a new server and start Postiz.
# Run on the NEW server, in a fresh clone of the repo:
#   bash deploy/restore.sh /path/to/postiz-YYYYMMDD-HHMM.tar [https://new-address]
# Stop Postiz on the old server first (backup.sh --keep-stopped), or both
# servers will publish the same scheduled posts.
set -euo pipefail

ARCHIVE="${1:?Give the backup .tar file}"
NEW_URL="${2:-}"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"

DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo docker)
COMPOSE=("${DOCKER[@]}" compose -f docker-compose.yaml -f deploy/docker-compose.server.yaml)
PROJECT="$("${COMPOSE[@]}" config 2>/dev/null | sed -n 's/^name: //p' | head -n 1)"
[ -n "$PROJECT" ] || PROJECT="$(basename "$REPO_DIR" | tr '[:upper:]' '[:lower:]')"

WORK="$(mktemp -d)"
tar xf "$ARCHIVE" -C "$WORK"
SRC="$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -n 1)"

if [ -f .env ]; then cp .env .env.before-restore; fi
umask 077
cp "$SRC/env" .env
if [ -n "$NEW_URL" ]; then
  sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=${NEW_URL%/}|" .env
fi

echo "Creating the containers and volumes (not started yet)..."
"${COMPOSE[@]}" pull
"${COMPOSE[@]}" create

for F in "$SRC"/vol-*.tar.gz; do
  SHORT="$(basename "$F" .tar.gz)"; SHORT="${SHORT#vol-}"
  V="${PROJECT}_${SHORT}"
  echo "  $SHORT"
  "${DOCKER[@]}" volume inspect "$V" >/dev/null 2>&1 || \
    "${DOCKER[@]}" volume create --label "com.docker.compose.project=$PROJECT" \
      --label "com.docker.compose.volume=$SHORT" "$V" >/dev/null
  "${DOCKER[@]}" run --rm -v "$V":/v -v "$SRC":/b:ro alpine \
    sh -c "rm -rf /v/* /v/..?* /v/.[!.]* 2>/dev/null; tar xzf /b/$(basename "$F") -C /v"
done

"${COMPOSE[@]}" up -d
rm -rf "$WORK"
set -a; . ./.env; set +a
echo
echo "Postiz is starting at ${PUBLIC_URL}. Add the redirect URLs for this address"
echo "to each platform's developer app (bash deploy/server-setup.sh prints them)."

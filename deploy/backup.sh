#!/usr/bin/env bash
# Aavanto: back up everything Postiz needs to move to another server: .env,
# the Postiz database (posts, channels, schedules), Temporal's database (the
# timers that publish scheduled posts), Redis and the uploaded media.
# Run on the server:  bash deploy/backup.sh
# It stops Postiz for a few minutes so the copy is consistent, then starts
# it again (pass --keep-stopped when moving, so nothing posts twice).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"

DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo docker)
COMPOSE=("${DOCKER[@]}" compose -f docker-compose.yaml -f deploy/docker-compose.server.yaml)
PROJECT="$("${COMPOSE[@]}" config 2>/dev/null | sed -n 's/^name: //p' | head -n 1)"
[ -n "$PROJECT" ] || PROJECT="$(basename "$REPO_DIR" | tr '[:upper:]' '[:lower:]')"

STAMP="$(date +%Y%m%d-%H%M)"
OUT="${BACKUP_DIR:-$REPO_DIR/backups}/postiz-$STAMP"
mkdir -p "$OUT"
umask 077

echo "Saving a database dump while Postiz runs (an extra safety copy)..."
"${DOCKER[@]}" exec postiz-postgres pg_dump -U postiz-user -d postiz-db-local -Fc \
  > "$OUT/postiz-db.dump" || echo "pg_dump failed; the volume copy below still runs."

echo "Stopping Postiz for the copy..."
"${COMPOSE[@]}" stop

VOLUMES="$("${DOCKER[@]}" volume ls -q --filter "label=com.docker.compose.project=$PROJECT")"
[ -n "$VOLUMES" ] || { echo "No volumes found for project $PROJECT."; exit 1; }
for V in $VOLUMES; do
  SHORT="${V#"${PROJECT}"_}"
  echo "  $SHORT"
  "${DOCKER[@]}" run --rm -v "$V":/v:ro -v "$OUT":/b alpine \
    tar czf "/b/vol-$SHORT.tar.gz" -C /v .
done
cp .env "$OUT/env"

if [ "${1:-}" = "--keep-stopped" ]; then
  echo "Postiz stays stopped (moving). Start it here again with: ${COMPOSE[*]} start"
else
  "${COMPOSE[@]}" start
fi

tar cf "$OUT.tar" -C "$(dirname "$OUT")" "$(basename "$OUT")" && rm -rf "$OUT"
echo
echo "Backup: $OUT.tar ($(du -h "$OUT.tar" | cut -f1)). It holds your keys: keep it private."

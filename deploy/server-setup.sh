#!/usr/bin/env bash
# Aavanto: install or update Postiz on a Linux server with Docker.
# Run on the server:  bash deploy/server-setup.sh
# Safe to run again: it keeps .env and your data, pulls the newest image
# and restarts.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"
COMPOSE=(docker compose -f docker-compose.yaml -f deploy/docker-compose.server.yaml)

command -v docker >/dev/null || { echo "Docker is not installed."; exit 1; }
docker compose version >/dev/null || { echo "Docker Compose v2 is missing."; exit 1; }

# Disk check: the images and data need roughly 8 GB free.
DOCKER_ROOT="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
FREE_GB=$(df -BG --output=avail "$(dirname "$DOCKER_ROOT")" | tail -1 | tr -dc '0-9')
echo "Docker stores data in $DOCKER_ROOT ($FREE_GB GB free)."
if [ "${FREE_GB:-0}" -lt 8 ]; then
  echo "Warning: less than 8 GB free there. See AAVANTO-SETUP.md, 'Server disk'."
fi

if [ ! -f .env ]; then
  echo
  echo "First run: creating .env"
  read -rp "Public https address of this server (no trailing slash): " PUBLIC_URL
  read -rp "LinkedIn Community Management app Client ID: " LINKEDIN_CLIENT_ID
  read -rsp "LinkedIn Community Management app Client Secret: " LINKEDIN_CLIENT_SECRET; echo
  umask 077
  cat > .env <<ENV
PUBLIC_URL=${PUBLIC_URL%/}
JWT_SECRET=$(openssl rand -hex 32)
LINKEDIN_CLIENT_ID=${LINKEDIN_CLIENT_ID}
LINKEDIN_CLIENT_SECRET=${LINKEDIN_CLIENT_SECRET}
SHOWN_PROVIDERS=linkedin,linkedin-page
ENV
  echo ".env saved (readable only by you)."
fi

set -a; . ./.env; set +a

git pull --ff-only || echo "git pull skipped (local changes?), using current files."
"${COMPOSE[@]}" pull
"${COMPOSE[@]}" up -d --remove-orphans
docker image prune -f >/dev/null

echo
echo "Postiz is starting (the first start takes a few minutes)."
echo "Open: ${PUBLIC_URL}"
echo "Add these redirect URLs to the LinkedIn app (Auth tab):"
echo "  ${PUBLIC_URL}/integrations/social/linkedin"
echo "  ${PUBLIC_URL}/integrations/social/linkedin-page"
echo "Logs: ${COMPOSE[*]} logs -f postiz"

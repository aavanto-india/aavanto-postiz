#!/usr/bin/env bash
# Aavanto: install or update Postiz on a Linux server with Docker.
# Run on the server:  bash deploy/server-setup.sh
# Safe to run again: it keeps .env and your data, pulls the newest image
# and restarts.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"

command -v docker >/dev/null || { echo "Docker is not installed."; exit 1; }

# Use plain docker if this user can reach the Docker daemon, else sudo.
DOCKER=(docker)
if ! docker info >/dev/null 2>&1; then
  if sudo -n docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
    echo "Using sudo for Docker (this user is not in the docker group)."
  else
    echo "Can't reach the Docker daemon."
    echo "Start it (sudo systemctl start docker, or sudo dockerd &) or add"
    echo "this user to the docker group, then run this script again."
    exit 1
  fi
fi
"${DOCKER[@]}" compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is missing."; exit 1; }
COMPOSE=("${DOCKER[@]}" compose -f docker-compose.yaml -f deploy/docker-compose.server.yaml)

# Disk check (a warning only): the images and data need roughly 8 GB free.
DOCKER_ROOT="$("${DOCKER[@]}" info -f '{{.DockerRootDir}}' 2>/dev/null | tail -n 1 | tr -d '[:space:]' || true)"
[ -n "$DOCKER_ROOT" ] || DOCKER_ROOT=/var/lib/docker
CHECK_DIR="$DOCKER_ROOT"
while [ ! -d "$CHECK_DIR" ] && [ "$CHECK_DIR" != "/" ]; do
  CHECK_DIR="$(dirname "$CHECK_DIR")"
done
FREE_GB="$(df -P -BG "$CHECK_DIR" 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || true)"
echo "Docker stores data in $DOCKER_ROOT (${FREE_GB:-?} GB free)."
if [ -n "$FREE_GB" ] && [ "$FREE_GB" -lt 8 ] 2>/dev/null; then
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
SHOWN_PROVIDERS=auto
ENV
  echo ".env saved (readable only by you)."
  echo "To add Facebook, Instagram, YouTube and others later, copy their lines"
  echo "from deploy/env.example into .env, fill in the keys, run this again."
fi

# Older .env files listed only LinkedIn: switch them to auto, so a platform
# shows once its keys are in .env (LinkedIn keeps showing).
if grep -qx 'SHOWN_PROVIDERS=linkedin,linkedin-page' .env; then
  cp .env .env.bak
  sed -i 's/^SHOWN_PROVIDERS=linkedin,linkedin-page$/SHOWN_PROVIDERS=auto/' .env
  echo "SHOWN_PROVIDERS set to auto in .env (old copy in .env.bak)."
fi

set -a; . ./.env; set +a

git pull --ff-only || echo "git pull skipped (local changes?), using current files."
"${COMPOSE[@]}" pull
"${COMPOSE[@]}" up -d --remove-orphans
"${DOCKER[@]}" image prune -f >/dev/null || true

echo
echo "Postiz is starting (the first start takes a few minutes)."
echo "Open: ${PUBLIC_URL}"
echo "Add these redirect URLs to the LinkedIn app (Auth tab):"
echo "  ${PUBLIC_URL}/integrations/social/linkedin"
echo "  ${PUBLIC_URL}/integrations/social/linkedin-page"
for P in facebook instagram instagram-standalone youtube threads x; do
  case "$P" in
    facebook|instagram) K="${FACEBOOK_APP_ID:-}" ;;
    instagram-standalone) K="${INSTAGRAM_APP_ID:-}" ;;
    youtube) K="${YOUTUBE_CLIENT_ID:-}" ;;
    threads) K="${THREADS_APP_ID:-}" ;;
    x) K="${X_API_KEY:-}" ;;
  esac
  if [ -n "$K" ]; then echo "  ${PUBLIC_URL}/integrations/social/$P   ($P app)"; fi
done
if [ -n "${AUTOMATIONS_VERIFY_TOKEN:-}" ]; then
  echo "Auto-replies are on. Meta app > Webhooks, callback URLs:"
  echo "  ${PUBLIC_URL}/api/public/automations/instagram   (Instagram)"
  echo "  ${PUBLIC_URL}/api/public/automations/facebook    (Page)"
  echo "  Verify token: the AUTOMATIONS_VERIFY_TOKEN in .env"
fi
echo "Logs: ${COMPOSE[*]} logs -f postiz"

#!/usr/bin/env bash
set -euo pipefail

target="/opt/stack/calendar-meeting-bot"
archive="${1:-/tmp/calendar-mini-app.tar}"

test -d "$target"
test -f "$target/.env.server"
test -f "$archive"

if tar -tf "$archive" | grep -Eq '(^|/)\.env(\.|$)|(^|/)data/app\.db$'; then
  echo "ARCHIVE_CONTAINS_SECRET_OR_DB"
  exit 1
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
sudo mkdir -p "$target/data/backups" /opt/stack/deploy-backups

if [[ -f "$target/data/app.db" ]]; then
  sudo cp -a "$target/data/app.db" "$target/data/backups/app-before-mini-app-$stamp.db"
fi

sudo tar \
  --exclude='./data' \
  --exclude='./.env.server' \
  -cf "/opt/stack/deploy-backups/calendar-code-before-mini-app-$stamp.tar" \
  -C "$target" .

sudo tar -xf "$archive" -C "$target"
cd "$target"
docker compose build calendar-bot
docker compose up -d calendar-bot

rm -f "$archive"
echo "DEPLOYED_BACKUP_STAMP=$stamp"
docker compose ps

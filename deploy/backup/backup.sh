#!/bin/sh
# Kjøres på VM-en hver natt (cron). Lager en kryptert databasekopi i /srv/spjelkdrift/backup,
# som Proxmox henter over Tailscale (proxmox-pull.sh). Beholder 7 dager lokalt.
#
#   crontab: 30 2 * * * /srv/spjelkdrift/backup/backup.sh >> /var/log/spjelkdrift-backup.log 2>&1
set -eu
cd /srv/spjelkdrift
. ./.env
OUT=/srv/spjelkdrift/backup/data
mkdir -p "$OUT"
FILE="$OUT/spjelkdrift-$(date +%Y-%m-%d).dump.age"

docker compose exec -T db pg_dump -U postgres -Fc spjelkdrift | age -r "$AGE_RECIPIENT" > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
# Filer (bilder og dokumenter) legges til her når fillagringen er på plass.

find "$OUT" -name 'spjelkdrift-*.dump.age' -mtime +7 -delete
echo "$(date -Is) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

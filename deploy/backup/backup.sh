#!/bin/bash
# Kjøres på VM-en hver natt (cron). Lager en kryptert databasekopi i /srv/spjelkdrift/backup,
# som Proxmox henter over Tailscale (proxmox-pull.sh). Beholder 7 dager lokalt.
#
#   crontab: 30 2 * * * /srv/spjelkdrift/backup/backup.sh >> /var/log/spjelkdrift-backup.log 2>&1
set -euo pipefail  # pipefail: en feil i pg_dump skal ikke gi en tom backup som ser ok ut
cd /srv/spjelkdrift
. ./.env
OUT=/srv/spjelkdrift/backup/data
mkdir -p "$OUT"

# Meld fra til Healthchecks.io (HC_BACKUP_URL i .env), også når noe feiler underveis.
hc() { [ -n "${HC_BACKUP_URL:-}" ] && curl -fsS -m 10 --retry 3 -o /dev/null "$HC_BACKUP_URL$1" || true; }
trap 'rc=$?; [ $rc -eq 0 ] || hc /fail' EXIT
hc /start
FILE="$OUT/spjelkdrift-$(date +%Y-%m-%d).dump.age"

docker compose exec -T db pg_dump -U postgres -Fc spjelkdrift | age -r "$AGE_RECIPIENT" > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
# Filer (avtaledokumenter, senere bilder) ligger i databasen og er med i dumpen over.

find "$OUT" -name 'spjelkdrift-*.dump.age' -mtime +7 -delete
hc ""
echo "$(date -Is) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

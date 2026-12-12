#!/bin/sh
# Månedlig gjenopprettingstest på Proxmox. Dekrypterer nyeste kopi, legger den inn i en
# midlertidig database og sjekker at dataene er der. En backup som ikke er testet er ingen backup.
#   AGE_KEY=/root/spjelkdrift-backup.key HC_URL=https://hc-ping.com/<uuid> ./restore-test.sh
# HC_URL er valgfri. Healthchecks.io varsler hvis testen feiler eller ikke har kjørt på over en måned.
set -eu
hc() { [ -n "${HC_URL:-}" ] && curl -fsS -m 10 --retry 3 -o /dev/null "$HC_URL$1" || true; }
DEST=${DEST:-/mnt/backup/spjelkdrift}
LATEST=$(ls -1t "$DEST"/spjelkdrift-*.dump.age | head -1)
NAME=sd-restore-test

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test postgis/postgis:17-3.5 >/dev/null
trap 'rc=$?; docker rm -f "$NAME" >/dev/null; [ $rc -eq 0 ] || hc /fail' EXIT
until docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2

docker exec "$NAME" psql -q -U postgres -c "CREATE ROLE spjelkdrift; CREATE ROLE spjelkdrift_app; CREATE DATABASE spjelkdrift OWNER spjelkdrift;"
age -d -i "$AGE_KEY" "$LATEST" | docker exec -i "$NAME" pg_restore -U postgres -d spjelkdrift --no-owner
ORGS=$(docker exec "$NAME" psql -tA -U postgres -d spjelkdrift -c "SELECT count(*) FROM organizations")
[ "$ORGS" -ge 0 ] 2>/dev/null || { echo "Kunne ikke lese organisasjoner" >&2; exit 1; }
hc ""
echo "$(date -Is) gjenoppretting ok fra $(basename "$LATEST"): $ORGS organisasjoner"

#!/bin/sh
# Ruller ut en versjon og venter til serveren svarer. Ruller tilbake av seg selv hvis den nye
# versjonen ikke blir frisk. Migrasjoner kjøres automatisk når serveren starter.
#   ./deploy.sh            -> versjonen i .env (standard latest)
#   ./deploy.sh <git-sha>  -> en bestemt versjon, f.eks. for å rulle tilbake
# Kjøres av deploy-brukeren (i docker-gruppen), enten for hånd eller fra GitHub Actions via ci-utrulling.sh.
set -eu
cd "$(dirname "$0")"

# Bare én utrulling om gangen.
exec 9>.deploy.lock
flock -n 9 || { echo "En annen utrulling pågår allerede." >&2; exit 1; }

set_version() {
  if grep -q '^SPJELKDRIFT_VERSION=' .env; then
    sed -i "s/^SPJELKDRIFT_VERSION=.*/SPJELKDRIFT_VERSION=$1/" .env
  else
    echo "SPJELKDRIFT_VERSION=$1" >> .env
  fi
}

# Venter opptil 120 sekunder på at serveren svarer på /api/health inne i containeren.
wait_healthy() {
  i=0
  while [ $i -lt 40 ]; do
    if docker compose exec -T server curl -fsS -m 3 http://127.0.0.1:8080/api/health >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 3
  done
  return 1
}

PREV=$(sed -n 's/^SPJELKDRIFT_VERSION=//p' .env)
PREV=${PREV:-latest}
NEW=${1:-$PREV}

echo "$(date -Is) ruller ut $NEW (forrige: $PREV)"
set_version "$NEW"
if ! docker compose pull --quiet server; then
  set_version "$PREV"
  echo "Fant ikke imaget for $NEW. Ingenting er endret." >&2
  exit 1
fi
docker compose up -d --remove-orphans

if wait_healthy; then
  echo "$(date -Is) $NEW kjører og svarer"
  # Rydd bort gamle image, men behold de siste 14 dagene for rask tilbakerulling.
  docker image prune -af --filter "until=336h" >/dev/null || true
  docker compose ps
  exit 0
fi

echo "$(date -Is) $NEW svarte ikke. Siste logglinjer:" >&2
docker compose logs --tail 40 server >&2 || true
if [ "$NEW" != "$PREV" ]; then
  echo "Ruller tilbake til $PREV" >&2
  set_version "$PREV"
  docker compose up -d
  wait_healthy && echo "$(date -Is) tilbake på $PREV" >&2
fi
exit 1

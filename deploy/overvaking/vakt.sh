#!/bin/sh
# Vakt på VM-en, hvert 5. minutt (cron, se vm/cron). Sjekker at alt er friskt og melder fra til
# Healthchecks.io (gratis). Healthchecks varsler på e-post/app når noe feiler, og også når meldingen
# uteblir, f.eks. fordi hele VM-en er nede. Den varsler bare når tilstanden endrer seg.
#
# Uten HC_VAKT_URL i .env skrives resultatet bare til loggen.
set -u
cd /srv/spjelkdrift || exit 1
. ./.env

FEIL=""
feil() { FEIL="${FEIL}- $1
"; }

# 1. Containerne kjører og er friske.
for svc in db server caddy; do
  id=$(docker compose ps -q "$svc" 2>/dev/null)
  if [ -z "$id" ]; then
    feil "$svc kjører ikke"
    continue
  fi
  status=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")
  case "$status" in
    "running healthy" | "running starting" | "running ") ;;
    *) feil "$svc: $status" ;;
  esac
done

# 2. Hele veien gjennom Caddy og HTTPS, slik brukerne går.
if ! curl -fsS -m 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1; then
  feil "https://$DOMAIN/api/health svarer ikke"
fi

# 3. Sertifikatet gjelder minst 14 dager til (Caddy fornyer ved 30 dager igjen).
if ! echo | openssl s_client -connect 127.0.0.1:443 -servername "$DOMAIN" 2>/dev/null \
    | openssl x509 -noout -checkend 1209600 >/dev/null 2>&1; then
  feil "HTTPS-sertifikatet går ut innen 14 dager eller kan ikke leses"
fi

# 4. Diskplass og minne.
DISK=$(df --output=pcent / | tail -1 | tr -dc '0-9')
[ "$DISK" -lt 85 ] || feil "disken er ${DISK} % full"
LEDIG=$(awk '/MemAvailable/ {a=$2} /MemTotal/ {t=$2} END {print int(a*100/t)}' /proc/meminfo)
[ "$LEDIG" -ge 5 ] || feil "bare ${LEDIG} % ledig minne"

# 5. Nattlig backup er laget (når den først har kjørt én gang).
if ls backup/data/spjelkdrift-*.dump.age >/dev/null 2>&1; then
  if [ -z "$(find backup/data -name 'spjelkdrift-*.dump.age' -mmin -1560)" ]; then
    feil "ingen ny backup siste 26 timer"
  fi
fi

if [ -z "$FEIL" ]; then
  [ -n "${HC_VAKT_URL:-}" ] && curl -fsS -m 10 --retry 3 -o /dev/null "$HC_VAKT_URL"
  exit 0
fi

printf '%s vakt fant feil:\n%s' "$(date -Is)" "$FEIL"
[ -n "${HC_VAKT_URL:-}" ] && curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "$FEIL" "$HC_VAKT_URL/fail"
exit 1

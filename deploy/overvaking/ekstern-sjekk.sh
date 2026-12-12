#!/bin/sh
# Oppetid sett utenfra. Kjøres på Proxmox hvert 5. minutt, så vi oppdager det vakt.sh på VM-en ikke
# kan se selv: DNS, brannmur eller nettet til leverandøren er nede.
#
#   crontab: */5 * * * * DOMAIN=drift.example.no HC_URL=https://hc-ping.com/<uuid> /root/spjelkdrift/ekstern-sjekk.sh
set -u
: "${DOMAIN:?sett DOMAIN}"
: "${HC_URL:?sett HC_URL}"

# To forsøk, så et enkelt nettverkshikk ikke gir varsel.
for _ in 1 2; do
  if curl -fsS -m 15 -o /dev/null "https://$DOMAIN/api/health"; then
    curl -fsS -m 10 --retry 3 -o /dev/null "$HC_URL"
    exit 0
  fi
  sleep 20
done

curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "https://$DOMAIN/api/health svarer ikke utenfra" "$HC_URL/fail"
exit 1

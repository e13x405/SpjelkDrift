#!/usr/bin/env bash
# Gjør klar veinettet så tegnede veier følger veien (OSRM). Kjøres én gang, og igjen når
# du vil ha oppdatert veinett (for eksempel hver vår). Trenger Docker og ca. 8 GB minne og
# 10 GB disk mens det bygges. Etterpå holder det med ca. 2 GB minne.
set -euo pipefail
cd "$(dirname "$0")"
# På maskiner der Docker nektes: DOCKER=podman ./klargjor.sh
DOCKER=${DOCKER:-docker}
mkdir -p data
IMG=ghcr.io/project-osrm/osrm-backend:latest

[ -f data/norway.osm.pbf ] || curl -fL -o data/norway.osm.pbf https://download.geofabrik.de/europe/norway-latest.osm.pbf

# Brøytebil kommer også inn på private innkjørsler og gårdsveier, som standardprofilen sperrer.
$DOCKER run --rm "$IMG" cat /opt/car.lua \
  | sed -E "s/'private', ?//; s/'delivery', ?//; s/'customers', ?//; s/'agricultural', ?//; s/'forestry', ?//" \
  > data/brøyting.lua

$DOCKER run --rm -v "$PWD/data:/data" "$IMG" osrm-extract -p /data/brøyting.lua /data/norway.osm.pbf
$DOCKER run --rm -v "$PWD/data:/data" "$IMG" osrm-partition /data/norway.osrm
$DOCKER run --rm -v "$PWD/data:/data" "$IMG" osrm-customize /data/norway.osrm
echo "Ferdig. Start med: docker compose --profile kart up -d osrm. Serveren i compose bruker OSRM_URL=http://osrm:5000, serveren utenfor compose bruker OSRM_URL=http://127.0.0.1:5000."

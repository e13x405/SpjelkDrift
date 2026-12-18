#!/usr/bin/env bash
# Gjør klar veinettet så tegnede veier følger veien (OSRM). Kjøres én gang, og igjen når
# du vil ha oppdatert veinett (for eksempel hver vår). Trenger Docker og ca. 8 GB minne og
# 10 GB disk mens det bygges. Etterpå holder det med ca. 2 GB minne.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
IMG=ghcr.io/project-osrm/osrm-backend:latest

[ -f data/norway.osm.pbf ] || curl -fL -o data/norway.osm.pbf https://download.geofabrik.de/europe/norway-latest.osm.pbf

# Brøytebil kommer også inn på private innkjørsler og gårdsveier, som standardprofilen sperrer.
docker run --rm "$IMG" cat /opt/car.lua \
  | sed -E "s/'private', ?//; s/'delivery', ?//; s/'customers', ?//; s/'agricultural', ?//; s/'forestry', ?//" \
  > data/brøyting.lua

docker run --rm -v "$PWD/data:/data" "$IMG" osrm-extract -p /data/brøyting.lua /data/norway.osm.pbf
docker run --rm -v "$PWD/data:/data" "$IMG" osrm-partition /data/norway.osrm
docker run --rm -v "$PWD/data:/data" "$IMG" osrm-customize /data/norway.osrm
echo "Ferdig. Start med: docker compose --profile kart up -d osrm  (og sett OSRM_URL=http://osrm:5000 på serveren)"

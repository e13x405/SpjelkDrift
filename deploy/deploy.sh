#!/bin/sh
# Henter nyeste image og starter på nytt. Migrasjoner kjøres automatisk ved oppstart.
#   ./deploy.sh            -> versjonen i .env (standard latest)
#   ./deploy.sh <git-sha>  -> en bestemt versjon, f.eks. for å rulle tilbake
set -eu
cd "$(dirname "$0")"
if [ $# -gt 0 ]; then
  sed -i "s/^SPJELKDRIFT_VERSION=.*/SPJELKDRIFT_VERSION=$1/" .env
fi
docker compose pull server
docker compose up -d
docker compose ps

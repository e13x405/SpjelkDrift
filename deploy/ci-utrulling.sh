#!/bin/sh
# Det eneste GitHub Actions får lov til å kjøre på VM-en. Nøkkelen til Actions står i
# ~deploy/.ssh/authorized_keys med command="/srv/spjelkdrift/ci-utrulling.sh",restrict, så selv om
# nøkkelen lekker kan den bare rulle ut et image som allerede ligger i ghcr.io.
#
# Actions sender git-sha som kommando og en tar.gz med driftsfilene fra deploy/ på stdin:
#   tar -czf - ... | ssh deploy@vm <git-sha>
set -eu
DIR=/srv/spjelkdrift
VERSION=${SSH_ORIGINAL_COMMAND:-}

case "$VERSION" in
  *[!0-9a-f]* | "") echo "Ugyldig versjon: forventet en git-sha" >&2; exit 2 ;;
esac
[ ${#VERSION} -eq 40 ] || { echo "Ugyldig versjon: forventet 40 tegn" >&2; exit 2; }

# Pakk ut i en midlertidig mappe og kopier bare kjente filer. .env og data røres aldri.
# Dette skriptet kopieres ikke over seg selv mens det kjører. Det oppdateres med oppsett-vm.sh.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
tar -xzf - -C "$TMP" --no-same-owner
for f in compose.yml Caddyfile deploy.sh postgres backup overvaking; do
  if [ -e "$TMP/$f" ]; then
    cp -R "$TMP/$f" "$DIR/"
  fi
done

# Caddy leser Caddyfile bare ved oppstart. Last den inn på nytt hvis den er endret.
"$DIR/deploy.sh" "$VERSION"
docker compose -f "$DIR/compose.yml" exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true

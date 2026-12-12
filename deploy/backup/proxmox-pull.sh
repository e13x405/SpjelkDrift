#!/bin/sh
# Kjøres på Proxmox hver natt etter backup.sh (f.eks. kl. 04). Henter krypterte kopier fra
# VM-en over Tailscale. VM-en har ingen tilgang hit, så en hacket VM kan ikke slette backupene.
#
# Oppsett på VM-en: en egen bruker «backup» med lesetilgang til /srv/spjelkdrift/backup/data og en
# SSH-nøkkel i ~backup/.ssh/authorized_keys begrenset slik:
#   command="rrsync -ro /srv/spjelkdrift/backup/data",restrict ssh-ed25519 AAAA... proxmox
set -eu
VM=${VM:-spjelkdrift-vm}          # Tailscale-navnet til VM-en
DEST=${DEST:-/mnt/backup/spjelkdrift}
KEEP_DAYS=${KEEP_DAYS:-90}

mkdir -p "$DEST"
rsync -a --ignore-existing "backup@$VM:" "$DEST/"
find "$DEST" -name 'spjelkdrift-*.dump.age' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) hentet, nyeste: $(ls -1t "$DEST" | head -1)"

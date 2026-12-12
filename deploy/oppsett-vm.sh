#!/bin/bash
# Gjør en ny, tom VM (Debian 12/13 eller Ubuntu 24.04) klar for SpjelkDrift. Kjøres som root.
# Trygt å kjøre flere ganger: det som allerede er gjort hoppes over, og .env overskrives aldri.
#
# Fra en maskin med repoet:
#   scp -r deploy root@<vm>:/root/spjelkdrift-deploy
#   ssh -t root@<vm> /root/spjelkdrift-deploy/oppsett-vm.sh
#
# Skriptet spør om det det trenger. Svarene kan også gis som miljøvariabler:
#   DOMAIN, AGE_RECIPIENT, GHCR_TOKEN, GHCR_USER, PROXMOX_PUBKEY, HC_VAKT_URL, HC_BACKUP_URL
set -euo pipefail

SRC=$(cd "$(dirname "$0")" && pwd)
DIR=/srv/spjelkdrift
GHCR_USER=${GHCR_USER:-e13x405}

steg() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
spor() {  # spor VAR "Spørsmål" [valgfri]
  local var=$1 tekst=$2 valgfri=${3:-}
  if [ -n "${!var:-}" ]; then return; fi
  if [ ! -t 0 ]; then
    [ -n "$valgfri" ] && return
    echo "Mangler $var, og ingen terminal å spørre i." >&2
    exit 1
  fi
  read -r -p "$tekst${valgfri:+ (Enter for å hoppe over)}: " "$var"
  if [ -z "${!var}" ] && [ -z "$valgfri" ]; then
    echo "$var må fylles inn." >&2
    exit 1
  fi
}

[ "$(id -u)" -eq 0 ] || { echo "Kjør som root." >&2; exit 1; }
. /etc/os-release
case "$ID" in debian | ubuntu) ;; *) echo "Støtter bare Debian og Ubuntu (fant $ID)." >&2; exit 1 ;; esac
[ -f "$SRC/compose.yml" ] || { echo "Kjør skriptet fra deploy-mappen." >&2; exit 1; }

steg "Spørsmål"
if [ ! -f "$DIR/.env" ]; then
  spor DOMAIN "Domene (f.eks. drift.firma.no, A-posten må peke hit)"
  spor AGE_RECIPIENT "Offentlig age-nøkkel fra Proxmox (age1...)"
fi
if [ ! -f /home/deploy/.docker/config.json ]; then
  spor GHCR_TOKEN "GitHub-token med bare read:packages"
fi
if ! grep -qs rrsync /home/backup/.ssh/authorized_keys; then
  spor PROXMOX_PUBKEY "Offentlig SSH-nøkkel til Proxmox (ssh-ed25519 ...)" valgfri
fi

steg "Pakker og oppdateringer"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg age rsync ufw unattended-upgrades cron logrotate openssl \
  sudo openssh-client
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
timedatectl set-timezone Europe/Oslo || true

steg "Swap"
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "La til 2 GB swap."
else
  echo "Har swap fra før."
fi

steg "Docker"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if ! cmp -s "$SRC/vm/docker-daemon.json" /etc/docker/daemon.json; then
  install -m 644 "$SRC/vm/docker-daemon.json" /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker >/dev/null

steg "Brukere"
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
usermod -aG docker deploy
id backup >/dev/null 2>&1 || useradd --create-home --shell /bin/sh backup
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -d -m 700 -o backup -g backup /home/backup/.ssh

steg "Filer i $DIR"
install -d -m 755 -o deploy -g deploy "$DIR"
for f in compose.yml Caddyfile deploy.sh ci-utrulling.sh .env.example postgres backup overvaking; do
  cp -R "$SRC/$f" "$DIR/"
done
chown -R deploy:deploy "$DIR"
install -d -m 750 -o root -g backup "$DIR/backup/data"

if [ ! -f "$DIR/.env" ]; then
  pw() { openssl rand -hex 24; }  # hex, så passordet fungerer rett i database-URL-en
  cat > "$DIR/.env" <<EOF
DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(pw)
SD_OWNER_PASSWORD=$(pw)
SD_APP_PASSWORD=$(pw)
SPJELKDRIFT_VERSION=latest
AGE_RECIPIENT=$AGE_RECIPIENT
HC_VAKT_URL=${HC_VAKT_URL:-}
HC_BACKUP_URL=${HC_BACKUP_URL:-}
EOF
  echo "Laget .env med nye passord."
else
  echo ".env finnes, rører den ikke."
fi
chown deploy:deploy "$DIR/.env"
chmod 600 "$DIR/.env"

steg "Innlogging til ghcr.io"
if [ -n "${GHCR_TOKEN:-}" ]; then
  echo "$GHCR_TOKEN" | sudo -u deploy -H docker login ghcr.io -u "$GHCR_USER" --password-stdin
else
  echo "Allerede logget inn."
fi

steg "Nøkkel for GitHub Actions"
CI_NOKKEL=""
if ! grep -qs 'ci-utrulling' /home/deploy/.ssh/authorized_keys; then
  TMPK=$(mktemp -d)
  ssh-keygen -q -t ed25519 -N '' -C "github-actions-spjelkdrift" -f "$TMPK/id"
  echo "command=\"$DIR/ci-utrulling.sh\",restrict $(cat "$TMPK/id.pub")" >> /home/deploy/.ssh/authorized_keys
  CI_NOKKEL=$(cat "$TMPK/id")
  rm -rf "$TMPK"
fi
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

steg "Backup-bruker for Proxmox"
if [ -n "${PROXMOX_PUBKEY:-}" ]; then
  echo "command=\"rrsync -ro $DIR/backup/data\",restrict $PROXMOX_PUBKEY" >> /home/backup/.ssh/authorized_keys
  chown backup:backup /home/backup/.ssh/authorized_keys
  chmod 600 /home/backup/.ssh/authorized_keys
fi

steg "Cron og logger"
install -d -m 750 /var/log/spjelkdrift
install -m 644 "$SRC/vm/cron" /etc/cron.d/spjelkdrift
install -m 644 "$SRC/vm/logrotate" /etc/logrotate.d/spjelkdrift

steg "Brannmur"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
ufw allow in on tailscale0 >/dev/null
ufw --force enable >/dev/null
echo "Åpent: 22 (SSH), 80 og 443 (web). Alt over Tailscale er åpent."

steg "SSH"
# Slå bare av passord hvis noen andre enn deploy/backup kan logge inn med nøkkel, ellers låser vi oss ute.
HAR_NOKKEL=""
for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do
  case "$f" in /home/deploy/* | /home/backup/*) continue ;; esac
  if grep -qsE '(ssh-(ed25519|rsa)|ecdsa-sha2|sk-ssh)' "$f"; then HAR_NOKKEL=1; fi
done
if [ -n "$HAR_NOKKEL" ]; then
  install -m 644 "$SRC/vm/sshd.conf" /etc/ssh/sshd_config.d/10-spjelkdrift.conf
  sshd -t
  systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
  echo "Passordinnlogging er slått av."
else
  echo "ADVARSEL: fant ingen SSH-nøkkel for root eller din egen bruker. Lar passordinnlogging stå på."
fi

steg "Tailscale"
if ! command -v tailscale >/dev/null; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
if ! tailscale status >/dev/null 2>&1; then
  if [ -t 0 ]; then
    tailscale up --hostname spjelkdrift-vm
  else
    echo "Kjør «tailscale up --hostname spjelkdrift-vm» for å koble VM-en til Tailscale."
  fi
fi

steg "Starter SpjelkDrift"
if sudo -u deploy -H "$DIR/deploy.sh"; then
  echo "SpjelkDrift kjører."
else
  echo "Fikk ikke startet ennå. Se «docker compose logs» i $DIR. Sjekk at domenet peker hit og at tokenet stemmer."
fi

steg "Ferdig"
IP=$(curl -fsS -4 -m 5 https://ifconfig.co 2>/dev/null || hostname -I | awk '{print $1}')
cat <<EOF
Gjenstår:

1. Første organisasjon:
   cd $DIR && sudo -u deploy docker compose exec server spjelkdrift create-org \\
     --name "Firma AS" --admin-email deg@example.no --admin-name "Ditt navn"

2. På GitHub: repoet > Settings > Secrets and variables > Actions
   Variables:  DEPLOY_HOST   = $IP
               DEPLOY_DOMAIN = $(sed -n 's/^DOMAIN=//p' "$DIR/.env")
   Secrets:    DEPLOY_KNOWN_HOSTS = (blokken under)
               DEPLOY_SSH_KEY     = (den private nøkkelen under, hvis den vises)

--- DEPLOY_KNOWN_HOSTS ---
$(for k in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub; do [ -f "$k" ] && echo "$IP $(cut -d' ' -f1,2 "$k")"; done)
EOF
if [ -n "$CI_NOKKEL" ]; then
  cat <<EOF
--- DEPLOY_SSH_KEY (vises bare nå, lagres ikke på VM-en) ---
$CI_NOKKEL
EOF
fi
cat <<EOF

3. Overvåking: lag to sjekker på healthchecks.io (gratis) og legg ping-URL-ene i $DIR/.env
   som HC_VAKT_URL (periode 5 min, grace 10 min) og HC_BACKUP_URL (periode 1 dag, grace 2 timer).
   Se deploy/README.md.
EOF

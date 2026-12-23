# Drift

Alt kjører på én leid VM i Norge eller EU/EØS med Docker Compose: PostgreSQL/PostGIS, SpjelkDrift-serveren
(som også leverer web-appen) og Caddy for HTTPS. Start med 2–4 kjerner, 4–8 GB minne og 80 GB disk.
Debian 12/13 eller Ubuntu 24.04.

| Fil | Hva |
|---|---|
| `oppsett-vm.sh` | Gjør en tom VM klar, én gang (kan kjøres på nytt) |
| `compose.yml`, `Caddyfile` | Tjenestene og HTTPS |
| `deploy.sh` | Ruller ut en versjon, venter til den svarer, ruller tilbake hvis ikke |
| `ci-utrulling.sh` | Det eneste GitHub Actions får kjøre på VM-en |
| `overvaking/` | Vakt på VM-en og oppetidssjekk utenfra |
| `backup/` | Nattlig kryptert backup, henting til Proxmox og gjenopprettingstest |
| `vm/` | Cron, logrotate, Docker- og SSH-innstillinger som oppsettet legger inn |

## Første gang

**Før du starter:**

1. Lag VM-en med din egen SSH-nøkkel, og pek domenet (A-post) til IP-adressen.
2. Lag et backup-nøkkelpar **på Proxmox**: `age-keygen -o /root/spjelkdrift-backup.key`. Du trenger den
   offentlige nøkkelen (linjen `# public key: age1...`). Den private skal aldri ligge på VM-en.
3. Lag et GitHub-token (classic) med bare `read:packages`, uten utløpsdato. Imaget er privat.
4. Valgfritt: en SSH-nøkkel på Proxmox for backup-hentingen (`ssh-keygen -t ed25519`).

**Kjør oppsettet** fra en maskin med repoet:

```sh
scp -r deploy root@<vm>:/root/spjelkdrift-deploy
ssh -t root@<vm> /root/spjelkdrift-deploy/oppsett-vm.sh
```

Skriptet spør om domene, age-nøkkel, token og Proxmox-nøkkel, og gjør resten: oppdateringer og automatiske
sikkerhetsoppdateringer, swap, Docker, brannmur (bare 22, 80 og 443), SSH bare med nøkkel, Tailscale,
brukerne `deploy` og `backup`, `.env` med nye passord, cron for backup og vakt, og starter SpjelkDrift.

Til slutt skriver det ut det du skal legge inn på GitHub (repoet > Settings > Secrets and variables > Actions):

| Navn | Type | Verdi |
|---|---|---|
| `DEPLOY_HOST` | Variable | IP-adressen til VM-en |
| `DEPLOY_DOMAIN` | Variable | Domenet, brukes til sjekken etter utrulling |
| `DEPLOY_PORT` | Variable | Bare hvis SSH ikke er på port 22 |
| `DEPLOY_KNOWN_HOSTS` | Secret | Vertsnøkkelen til VM-en, så Actions vet at det er riktig maskin |
| `DEPLOY_SSH_KEY` | Secret | Privat nøkkel for utrulling. Vises bare én gang og lagres ikke på VM-en |

Lag så første organisasjon:

```sh
cd /srv/spjelkdrift
sudo -u deploy docker compose exec server spjelkdrift create-org --name "Firma AS" --admin-email ... --admin-name ...
```

Kommandoen skriver ut et engangspassord.

## Innlogging med passnøkkel (Face ID)

Passnøkler bindes til domenet og krever https. På VM-en settes `INNLOGGING_URL` til `https://$DOMAIN` av seg selv.
Byttes domenet, virker ikke gamle passnøkler, og alle må legge til en ny. Passordet virker uansett.

På en testmaskin med Tailscale gir `tailscale serve` gratis https inne på Tailscale-nettet:

1. Slå på HTTPS Certificates under DNS i Tailscale-kontoen (én gang). Maskinnavnet blir da synlig i en offentlig
   sertifikatlogg, men siden kan fortsatt bare nås fra Tailscale-nettet.
2. `sudo tailscale serve --bg 5173`. Det står på også etter omstart.
3. Sett `INNLOGGING_URL=https://<maskin>.<nett>.ts.net` i `server/.env` og start serveren på nytt. `COOKIE_SECURE=false`
   kan bli stående, så den gamle http-adressen virker som før for appen.

## Innlogging med Google

Valgfritt og gratis. Uten nøklene er knappen skjult. Krever at `INNLOGGING_URL` er satt (se over). Folk kobler selv til
Google-kontoen under Min konto, og en konto som ikke er koblet til, slipper ikke inn.

1. Åpne https://console.cloud.google.com/auth/clients, lag et prosjekt («SpjelkDrift») og fyll ut appnavn og e-post.
   Velg «External» som publikum.
2. Legg til e-postadressene som skal prøve det, under Audience > Test users, så lenge appen står som «Testing».
3. Clients > Create client > Web application. Legg inn `<INNLOGGING_URL>/api/auth/google/tilbake` under Authorized
   redirect URIs, for eksempel `https://app.spjelkdrift.no/api/auth/google/tilbake`.
4. Kopier Client ID og Client secret (vises bare én gang) til `GOOGLE_CLIENT_ID` og `GOOGLE_CLIENT_SECRET` i `.env`, og
   start serveren på nytt.

## Utrulling

Hver endring på `main` som består CI bygger et image (`ghcr.io/e13x405/spjelkdrift:<git-sha>`) og
rulles ut automatisk. Utrullingen hoppes over til `DEPLOY_HOST` er satt.

Slik går det:

1. Actions logger inn som `deploy` med en nøkkel som bare kan kjøre `ci-utrulling.sh` (`command=` i
   `authorized_keys`). Selv om nøkkelen lekker kan den bare rulle ut et image som allerede ligger i ghcr.io.
2. Driftsfilene fra `deploy/` følger med, så `compose.yml` og `Caddyfile` alltid stemmer med versjonen.
   `.env` og data røres aldri.
3. `deploy.sh` henter imaget, starter serveren på nytt (migrasjoner kjøres ved oppstart) og venter til
   `/api/health` svarer. Svarer den ikke innen to minutter, rulles det tilbake til forrige versjon og
   jobben blir rød.
4. Caddy holder på forespørslene i opptil 30 sekunder mens serveren starter, så brukerne merker lite.

Fordi tilbakerulling setter gammel kode på en database som allerede er migrert, skal migrasjoner være
bakoverkompatible: legg til kolonner og tabeller, fjern dem først i en senere versjon.

**Rulle tilbake for hånd:** Actions > Utrulling > Run workflow, med git-sha-en du vil tilbake til. Eller på VM-en:

```sh
cd /srv/spjelkdrift && sudo -u deploy ./deploy.sh <git-sha>
```

`ci-utrulling.sh` oppdateres ikke av utrullingen (et skript skal ikke skrive over seg selv mens det kjører).
Endres den, kjør `oppsett-vm.sh` på nytt.

## Backup

| Hva | Hvor | Når |
|---|---|---|
| `backup/backup.sh` | VM-en, cron | Hver natt 02:30. Kryptert `pg_dump`, 7 dager lokalt |
| `backup/proxmox-pull.sh` | Proxmox, cron | Hver natt 04:00. Henter over Tailscale, 90 dager |
| `backup/restore-test.sh` | Proxmox, cron | Den 1. hver måned. Gjenoppretter nyeste kopi i en midlertidig database |

Proxmox henter, VM-en sender ikke. En hacket VM kan derfor verken lese eller slette backupene.
Oppsettet lager `backup`-brukeren og legger inn Proxmox-nøkkelen begrenset til `rrsync -ro`.

Når betalende kunder kommer: legg en ekstra kopi utenfor huset (for eksempel en billig S3-bøtte i EU).

## Overvåking

Gratis og uten noe ekstra å drifte. [Healthchecks.io](https://healthchecks.io) (gratisplanen har 20 sjekker)
tar imot ping og varsler på e-post, i appen eller via ntfy/Telegram når noe feiler, **og når pingen uteblir**,
f.eks. fordi hele VM-en er nede. Den varsler bare når tilstanden endrer seg, ikke hvert 5. minutt.

Lag fire sjekker:

| Sjekk | Periode / grace | Pinges av | Fanger |
|---|---|---|---|
| Vakt | 5 min / 10 min | `overvaking/vakt.sh` på VM-en (cron) | Container nede eller usunn, HTTPS svarer ikke, sertifikat går ut innen 14 dager, disk over 85 %, under 5 % ledig minne, ingen backup siste 26 timer, hele VM-en borte |
| Backup | 1 dag / 2 timer | `backup/backup.sh` | Backupen feilet eller kjørte ikke |
| Utenfra | 5 min / 10 min | `overvaking/ekstern-sjekk.sh` på Proxmox | DNS, brannmur eller nettet til leverandøren |
| Gjenoppretting | 31 dager / 2 dager | `backup/restore-test.sh` på Proxmox | Backupen kan ikke gjenopprettes |

De to første URL-ene legges i `/srv/spjelkdrift/.env` som `HC_VAKT_URL` og `HC_BACKUP_URL`. De to siste
gis som `HC_URL` i crontab på Proxmox:

```cron
*/5 * * * * DOMAIN=drift.firma.no HC_URL=https://hc-ping.com/<uuid> /root/spjelkdrift/ekstern-sjekk.sh
0 5 1 * * AGE_KEY=/root/spjelkdrift-backup.key HC_URL=https://hc-ping.com/<uuid> /root/spjelkdrift/restore-test.sh
```

Logger: `docker compose logs -f server` (Docker roterer dem selv) og `/var/log/spjelkdrift/` for vakt og backup.
Feilsporing (gratisnivå) kobles på senere.

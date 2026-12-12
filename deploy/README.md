# Drift

Alt kjører på én leid VM i Norge eller EU/EØS med Docker Compose: PostgreSQL/PostGIS, SpjelkDrift-serveren
(som også leverer web-appen) og Caddy for HTTPS. Start med 2–4 kjerner, 4–8 GB minne og 80 GB disk.

## Første gang

1. Lag VM-en (Debian/Ubuntu), installer Docker, `age` og Tailscale. Pek domenet (A-post) til VM-en.
2. Kopier `deploy/` til `/srv/spjelkdrift` på VM-en.
3. `cp .env.example .env` og fyll inn domene og tre passord (`openssl rand -base64 32`).
4. Lag et backup-nøkkelpar **på Proxmox**: `age-keygen -o /root/spjelkdrift-backup.key`. Legg den offentlige
   nøkkelen (linjen `# public key: age1...`) i `AGE_RECIPIENT` i `.env` på VM-en. Den private nøkkelen skal
   aldri ligge på VM-en.
5. Imaget er privat på GitHub. Lag et token med bare `read:packages` og kjør `docker login ghcr.io -u e13x405`.
6. `docker compose up -d`
7. Første organisasjon:
   `docker compose exec server spjelkdrift create-org --name "Firma AS" --admin-email ... --admin-name ...`
   Kommandoen skriver ut et engangspassord.

## Ny versjon

Hver endring på `main` bygger et nytt image i GitHub Actions (`ghcr.io/e13x405/spjelkdrift:latest` og `:<git-sha>`).

```sh
cd /srv/spjelkdrift && ./deploy.sh            # nyeste
./deploy.sh <git-sha>                          # bestemt versjon / rulle tilbake
```

Migrasjoner kjøres automatisk når serveren starter. Aldri endre databasen for hånd.

## Backup

| Hva | Hvor | Når |
|---|---|---|
| `backup/backup.sh` | VM-en, cron | Hver natt 02:30. Kryptert `pg_dump`, 7 dager lokalt |
| `backup/proxmox-pull.sh` | Proxmox, cron | Hver natt 04:00. Henter over Tailscale, 90 dager |
| `backup/restore-test.sh` | Proxmox, cron | Første søndag i måneden. Gjenoppretter nyeste kopi i en midlertidig database |

Proxmox henter, VM-en sender ikke. En hacket VM kan derfor verken lese eller slette backupene.
Oppsett av den begrensede `backup`-brukeren står øverst i `proxmox-pull.sh`.

Når betalende kunder kommer: legg en ekstra kopi utenfor huset (for eksempel en billig S3-bøtte i EU).

## Overvåking

- Oppetid: pek en gratis oppetidstjeneste mot `https://<domene>/api/health`.
- Feil: serveren logger til stdout (`docker compose logs -f server`). Feilsporing (gratisnivå) kobles på senere.

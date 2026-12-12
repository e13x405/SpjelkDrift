# SpjelkDrift

FDV- og driftssystem for bedrifter og kommuner: oppgaver, timer, sesongdrift med GPS, brannvern og mer.
Én kjerne for alle kunder, og moduler som slås av og på per organisasjon.

- Produktgrunnlag: https://claude.ai/artifact/TLDCowQeFMPHvQ6gtJti74
- Arkitektur og teknologivalg: https://claude.ai/artifact/XxWxVqhqmnZABUkjzeMLB8
- Design og skjermer: https://claude.ai/artifact/LBUuNgQ8A7Qw7uQtSAtUpR

## Oppbygning

| Mappe | Hva | Teknologi |
|---|---|---|
| `server/` | API, innlogging, kundeskille, moduler, jobbkø | Rust, Axum, SQLx, PostgreSQL + PostGIS |
| `web/` | Kontor-appen | React, Vite, TanStack Router/Query, Tailwind |
| `mobile/` | Felt-appen | Expo (React Native), Expo Router |
| `packages/api/` | Typet API-klient, generert fra serveren | openapi-typescript, openapi-fetch |
| `packages/theme/` | Designtokens («Miami-blå») for web og mobil | `tokens.json` → CSS-variabler |
| `deploy/` | Drift på én VM, backup til Proxmox | Docker Compose, Caddy |
| `assets/logo/` | Logo og app-ikon | SVG/PNG |

## Kom i gang lokalt

Krever Docker, Rust (stable), Node 22 og pnpm 10.

```sh
docker compose -f compose.dev.yml up -d          # PostgreSQL med PostGIS
pnpm install

cd server
cp .env.example .env
cargo run -- create-org --name "Test AS" --admin-email deg@example.no --admin-name "Ditt navn"
cargo run                                         # migrerer og starter på http://127.0.0.1:8080
```

I et annet vindu:

```sh
pnpm dev:web                                      # http://localhost:5173, /api går til serveren
pnpm dev:mobil                                    # Expo. Sett EXPO_PUBLIC_API_URL=http://<din-ip>:8080
```

**Teste sjåførappen på iPhone med Expo Go.** Installer Expo Go fra App Store. Kjør
`EXPO_PUBLIC_API_URL=http://<maskin>:<port> pnpm dev:mobil -- --tunnel` (eller uten `--tunnel` på samme nett)
og skann QR-koden med kameraet. Expo Go har ikke bakgrunns-GPS, så appen holder skjermen på og må være
åpen under turen. For GPS med skjermen av trengs en dev build: `npx eas-cli@latest build --profile development --platform ios`.

## Vanlige oppgaver

| Hva | Kommando |
|---|---|
| Tester (server) | `cd server && cargo test` |
| Typesjekk alt (web, mobil, pakker) | `pnpm typecheck` |
| Ny databasemigrasjon | `cd server && cargo sqlx migrate add <navn>` |
| Etter endring i SQL-spørringer | `cd server && cargo sqlx prepare -- --all-targets` (sjekk inn `.sqlx/`) |
| Etter endring i API-et | `pnpm api:gen` (sjekk inn `packages/api/`) |
| Etter endring i farger/mål | rediger `packages/theme/tokens.json`, kjør `pnpm theme:gen` |

CI kjører det samme og stopper hvis genererte filer ikke er oppdatert.

## Slik henger det sammen

**Kundeskille.** Alle kunder deler én database. Hver tabell med kundedata har `organization_id` og
radnivåsikkerhet (RLS). Serveren kjører som rollen `spjelkdrift_app`, som ikke eier tabellene, og
setter `app.org_id` i hver transaksjon (`server/src/db.rs`). En spørring som glemmer filteret ser
derfor fortsatt bare egen organisasjon. Testene i `server/tests/api.rs` sjekker dette.

**Innlogging.** E-post og passord (Argon2). Web får en HttpOnly-cookie, mobilappen et token i sikker
lagring. Økten varer 30 dager på web og 180 dager på mobil. Microsoft, Apple og ID-porten kommer
senere som OpenID Connect, koblet til den samme kontoen.

**Organisasjon per kall.** Klienten sender `X-Org-Id`. Serveren sjekker medlemskap og rolle og
henter påslåtte moduler (`OrgContext` i `server/src/auth/extract.rs`).

**Moduler.** Listen står i `server/src/modules.rs`. En håndterer for en modul starter med
`ctx.require_module(Module::X)?`, og appene viser bare menyvalg for moduler som er på.

**Endringslogg.** All skriving logges med `audit::record` i samme transaksjon.

**Bakgrunnsjobber.** Kø i PostgreSQL (`server/src/jobs.rs`). Ingen Redis.

## Drift

Se [deploy/README.md](deploy/README.md).

# Regler for SpjelkDrift-repoet

Gjelder både mennesker og AI-assistenter. Skriv kommentarer, commit-meldinger og tekst i UI på norsk (bokmål).

## Prinsipper

- Brukervennlighet først. En feltarbeider skal klare en oppgave med bilde på under 30 sekunder, også uten dekning.
- Hold det lean: ingen nye tjenester å drifte (Redis, egne køer, administrerte databaser) uten at det er avtalt.
- Rust kun på serveren. Web og mobil er TypeScript.

## Server

- All lesing og skriving av kundedata går gjennom `OrgContext::begin` eller `db::scoped_tx`. Aldri bruk
  `state.pool` direkte mot tabeller med `organization_id`.
- Nye tabeller med kundedata skal ha `organization_id`, `ENABLE ROW LEVEL SECURITY` og en policy mot
  `app_org_id()`, i samme migrasjon. Legg til en test som viser at en annen organisasjon ikke ser radene.
- All skriving logges med `audit::record` i samme transaksjon.
- Databasen endres bare med migrasjoner (`cargo sqlx migrate add`). Endre aldri en migrasjon som er sluppet.
  Sjekk mot `main` før fletting at tidsstempelet er unikt, for flere PR-er går ofte parallelt.
- Bruk `sqlx::query!`-makroene, og kjør `cargo sqlx prepare -- --all-targets` etterpå.
- Nye endepunkter får `#[utoipa::path]` og registreres i `app::api_router`. Kjør `pnpm api:gen` etterpå.
- Ny modul: legg den til i `modules.rs`, sperr håndtererne med `ctx.require_module(...)`.

## Web og mobil

- Farger, radius og mål kommer bare fra `packages/theme/tokens.json`. Ingen hardkodede farger.
- Designregler: Miami-blå (`action`) aldri som stor flate eller som tekst på hvit bunn, alltid mørk tekst
  (`onAction`) på knapper, primærknapp minst 56 px, trykkflater minst 48 px, én hovedhandling per skjerm.
  Flatt og rolig: ingen glød, gradienter eller pynteskygger.
- Appen har egne verdier under `mobil` i tokens.json (iOS-grå bunn, hvite kort, fargede ikonfliser). Hent dem med
  `useTheme()`. Flatene skilles med farge, ikke rammer: kort er `surface`, rolige knapper er `raised`.
- Knapper i appen lages med `Knapp` og valg på samme linje med `Segment`, ikke for hånd. Ser knappen lav ut, gi den
  `hitSlop`. Turskjermen skal ikke ha en meny: kan appen foreslå det selv, skal den det.
- API-kall går gjennom `@spjelkdrift/api`. Ikke skriv typer for API-et for hånd.
- Mobil: se `mobile/AGENTS.md` for Expo-regler. Bruk `npx expo install` for nye pakker.

## Før du sier at noe er ferdig

Kjør det som gjelder delen du endret. CI kjører alt på hver PR.

| Endret | Kjør |
|---|---|
| `server/` | `cd server && cargo fmt && cargo clippy --all-targets -- -D warnings && cargo test` |
| `web/`, `mobile/` eller `packages/` | `pnpm typecheck`, og `pnpm build:web` når web er berørt |
| API-et | begge radene over, etter `pnpm api:gen` |
| `tokens.json` | begge radene over, etter `pnpm theme:gen` (`server/src/pdf.rs` har en kopi av fargene) |
| Bare dokumentasjon | ingenting |

Merkes endringen av brukerne, skriv et kort punkt øverst under «Ikke utgitt» i `CHANGELOG.md`. Filen er lang, så les
bare toppen.

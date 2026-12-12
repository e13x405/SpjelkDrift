# Endringslogg

Eneste kilde for versjoner. Appene viser «Hva er nytt» herfra.

## Ikke utgitt

- Brøyting med GPS (server): kunder, steder tegnet som punkt, vei eller område, ruter og prisavtaler
  (fastpris, per tur, per time eller en blanding).
- Turer som sjåføren starter og stopper selv. GPS-punkter kan sendes i bunter og på nytt fra telefonens
  buffer uten å bli dobbelt, og steder på ruten merkes som besøkt når bilen har vært der.
- Live-oversikt over turer for driftsleder, spor per tur og veier som følger veinettet (OSRM, valgfritt).
- Timeforslag etter tur fordelt på stedene, lagring av timene og godkjenning av driftsleder.
- Rå GPS slettes automatisk etter 90 dager. Besøk og timer beholdes som fakturagrunnlag.
- Fakturagrunnlag per periode fra prisavtaler, turer og godkjente timer, som CSV til regnskapsføreren
  (semikolon og desimalkomma, åpnes i Excel). Advarer om turer på steder uten avtale og timer som ikke er godkjent.
- Kundenummer i regnskapet kan lagres på kunden og følger med i fakturagrunnlaget.
- Automatisk utrulling til VM-en fra GitHub Actions, med helsesjekk og automatisk tilbakerulling.
- Oppsettskript for en ny VM, og overvåking med varsel via Healthchecks.io.

## 0.1.0 – 2026-12-12

Teknisk skjelett, uten funksjoner for sluttbrukere ennå.

- Rust-server (Axum, SQLx) med PostgreSQL/PostGIS og radnivåsikkerhet per organisasjon.
- Egen innlogging med e-post og passord. Cookie på web, token på mobil.
- Roller og modulsystem: moduler slås av og på per organisasjon, og serveren sperrer moduler som er av.
- Endringslogg på all skriving og jobbkø i PostgreSQL.
- Web-app (React + Vite) med innlogging, oversikt og modulinnstillinger.
- Mobilapp (Expo) med innlogging og oversikt.
- Designtokens «Miami-blå», lyst og mørkt tema, og logo.
- Docker-image, drift på én VM med Caddy, og kryptert nattlig backup hentet av Proxmox.

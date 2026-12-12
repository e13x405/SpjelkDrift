# Endringslogg

Eneste kilde for versjoner. Appene viser «Hva er nytt» herfra.

## Ikke utgitt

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

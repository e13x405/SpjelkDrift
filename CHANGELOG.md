# Endringslogg

Eneste kilde for versjoner. Appene viser «Hva er nytt» herfra.

## Ikke sluppet

### Sjåførappen (mobil)

- Start tur med ett trykk, med eller uten rute. Turen kan startes og kjøres helt uten dekning.
- «Tur pågår» med kart i fullskjerm fra Kartverket (kart eller gråtone), sporet du har kjørt og stedene på ruten.
- «Ferdig med stedet» som hovedknapp, og en liste over alle steder med status og «Hopp over».
- GPS bare mens turen pågår. Punktene lagres på telefonen og sendes i bunter når det er dekning.
- I egen app (dev build) fortsetter GPS med skjermen av. I Expo Go må appen holdes åpen.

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

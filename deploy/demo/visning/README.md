# Demo til visning

Legger inn «Mjøsvinter Drift», en oppdiktet brøytebedrift i Gjøvik: 5 sjåfører, 5 ruter, 33 steder, 11 kunder med
priser og fire snøfall. Siste natt har bilder, en bil i veien, en låst port, et skadet gjerde og ett sted sjåføren
glemte å merke.

Bedriften har egne brukere. Andre bedrifter i databasen, også «Demo Brøyting AS» med rutene der, blir ikke rørt.
Bruk den aldri i produksjon.

## Slik gjør du

Kjøres på maskinen der serveren står, fra denne mappen. Krever Node 22 og at serveren er bygget og kjører.

```sh
set -a; . ../../../server/.env; set +a
export VISNING_API=http://127.0.0.1:8081        # der serveren svarer
export VISNING_PASSORD='…'                      # minst 8 tegn, gjelder alle brukerne
# Er ikke psql installert på maskinen, går det gjennom databasen i containeren:
# export VISNING_PSQL="podman exec -i <container> psql -U postgres spjelkdrift"

node natt.mjs         # legger inn på nytt, også når den ligger der fra før. Tar under ett minutt
node natt.mjs kjor    # tre sjåfører kjører nå. La vinduet stå åpent, og trykk Ctrl+C etterpå
node natt.mjs slett   # tar bort bedriften
```

Leder på web: `marit@mjosvinter.example`. Sjåfør på telefonen: `ola@mjosvinter.example`. Ola er ledig under `kjor`.

## På visningsdagen

1. Kjør `node natt.mjs` samme dag, etter kl. 8. «Siste natt» er da natta som var. Før kl. 8 brukes natta før.
2. Vis «Spill av siste brøyting» på Hjem **før** du starter `kjor`. Når noen er ute, viser Hjem dem i stedet.
3. Start `node natt.mjs kjor`, og så en tur på telefonen som Ola. Sjåførene holder på i drøyt en time.
4. Ctrl+C tar bort turene til de tre. Turen du kjørte som Ola, blir liggende til neste `node natt.mjs`.

Siste steg i historien er `Elvebredden Borettslag`: stedet «Brennerigata gårdsplass» ble brøytet siste natt og har bilde.

## Bildene

Bildene i `bilder/` er tegnet på datamaskin. Bytt dem gjerne med egne, med samme filnavn: `ferdig-broytet.jpg`,
`bil-i-veien.jpg` og `skadet-gjerde.jpg`. Unngå skilt og folk som kan kjennes igjen.

## Kilder

`gjovik.json`: flatene er lest av Kartverkets topografiske kart (CC BY 4.0), og kjøreveiene er regnet ut på vegnettet i
NVDB (NLOD). Navn på bedrifter, kunder og folk er oppdiktet.

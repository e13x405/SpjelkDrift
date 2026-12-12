#!/bin/sh
# Kjøres én gang av postgres-containeren når databasen opprettes første gang.
# Lager to roller:
#   spjelkdrift      – eier tabellene, brukes bare til migrasjoner og admin-kommandoer
#   spjelkdrift_app  – serveren kjører som denne. Ikke eier, så radnivåsikkerhet (RLS) gjelder alltid.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE spjelkdrift LOGIN PASSWORD '${SD_OWNER_PASSWORD}';
CREATE ROLE spjelkdrift_app LOGIN PASSWORD '${SD_APP_PASSWORD}';
CREATE DATABASE spjelkdrift OWNER spjelkdrift;
SQL

# Utvidelser krever superbruker, så de lages her og ikke i migrasjonene.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname spjelkdrift <<SQL
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
GRANT ALL ON SCHEMA public TO spjelkdrift;
SQL

-- Driftsleder kan lage en konto med brukernavn og midlertidig passord. Personen må velge sitt eget
-- passord første gang de logger inn.
ALTER TABLE users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

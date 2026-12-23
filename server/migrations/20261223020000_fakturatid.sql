-- Tiden kunden skal betale for på et besøk, når lederen har godkjent eller rettet den. Tom = ikke tatt stilling til.
-- Holdes utenom timene til sjåføren (time_entries), så lønn ikke endres av det som faktureres.
ALTER TABLE site_visits
    ADD COLUMN billed_minutes int CHECK (billed_minutes BETWEEN 0 AND 1440);

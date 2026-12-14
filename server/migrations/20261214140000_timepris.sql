-- Intern timepris (øre per time) for å regne arbeidskostnad per sted og objekt i nøkkeltallene.
-- Tom = ikke satt, og nøkkeltallene viser bare timer.
ALTER TABLE organizations ADD COLUMN internal_hour_rate_ore bigint CHECK (internal_hour_rate_ore >= 0);

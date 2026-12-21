-- Hvor lang tid et sted vanligvis tar, i minutter. Satt for hånd av ledelsen; uten verdi brukes det typiske
-- fra turene som er kjørt (beregnes, lagres ikke). En stor parkeringsplass tar lengre tid enn en liten gårdsplass.
ALTER TABLE sites ADD COLUMN plan_minutes int CHECK (plan_minutes BETWEEN 1 AND 1440);

-- Område i en rute: en flate tegnet rundt for eksempel et næringsbygg eller en parkeringsplass,
-- så sjåføren ser nøyaktig hvor det skal kjøres. Samme tabell som veiroder, med geometrien Polygon.
ALTER TABLE route_roads DROP CONSTRAINT IF EXISTS route_roads_kind_check;
ALTER TABLE route_roads ADD CONSTRAINT route_roads_kind_check CHECK (kind IN ('jobb', 'transport', 'omrade'));

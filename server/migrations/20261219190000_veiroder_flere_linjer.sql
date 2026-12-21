-- En veirode kan være flere linjer (et veifelt valgt som område), så geometrien er ikke lenger bare LineString.
ALTER TABLE route_roads ALTER COLUMN shape TYPE geometry(Geometry, 4326);

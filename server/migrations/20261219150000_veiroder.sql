-- Veiroder i en rute: veistykker som tegnes direkte i ruten, ikke som steder.
--   jobb:      veien det skal gjøres jobb på (brøytes)
--   transport: veien man kjører for å komme til neste jobb
-- Veiroder har ingen kundeavtale og gir ikke fakturagrunnlag; de er kartet over hva ruten består av.
CREATE TABLE route_roads (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL,
    route_id         uuid NOT NULL,
    position         int NOT NULL,
    kind             text NOT NULL CHECK (kind IN ('jobb', 'transport')),
    name             text,
    shape            geometry(LineString, 4326) NOT NULL,
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX route_roads_route_idx ON route_roads (route_id, position);

GRANT SELECT, INSERT, UPDATE, DELETE ON route_roads TO spjelkdrift_app;
ALTER TABLE route_roads ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON route_roads
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

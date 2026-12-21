-- Bytte av sjåfør og/eller maskin for én natt. Gjelder bare den datoen og bruker ellers den faste tildelingen på ruten.
-- En rad erstatter hele tildelingen den natten (tom sjåfør eller maskin betyr «ingen»).
CREATE TABLE route_nights (
    organization_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    route_id         uuid NOT NULL,
    night            date NOT NULL,
    user_id          uuid REFERENCES users (id) ON DELETE SET NULL,
    equipment_id     uuid REFERENCES equipment (id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (route_id, night),
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX route_nights_org_night_idx ON route_nights (organization_id, night);

GRANT SELECT, INSERT, UPDATE, DELETE ON route_nights TO spjelkdrift_app;
ALTER TABLE route_nights ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON route_nights
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

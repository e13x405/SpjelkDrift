-- Utkall per rute: lederen ser hvilke ruter som har sjåfør, sjåføren sier når han er klar, serveren purrer selv,
-- og en rute kan gis til en annen uten et nytt utkall.
ALTER TABLE callouts
    ADD COLUMN activity      text NOT NULL DEFAULT 'broyting'
        CHECK (activity IN ('broyting', 'stroing', 'hovling', 'bortkjoring', 'annet')),
    -- Når arbeidet skal starte. Tom: nå.
    ADD COLUMN start_at      timestamptz,
    ADD COLUMN cancelled_at  timestamptz,
    ADD COLUMN cancelled_by  uuid REFERENCES users (id) ON DELETE SET NULL,
    ADD CONSTRAINT callouts_org_id_key UNIQUE (organization_id, id),
    -- Beskjeden er valgfri: «Brøyting nå» og ruten sier det meste.
    DROP CONSTRAINT callouts_message_check,
    ADD CONSTRAINT callouts_message_check CHECK (length(message) <= 500);

ALTER TABLE callout_answers
    -- Når sjåføren sier at han er klar til å kjøre.
    ADD COLUMN ready_at      timestamptz,
    ADD COLUMN seen_at       timestamptz,
    -- Sist sjåføren ble spurt. Settes på nytt når han får en rute til, og purringen regnes herfra.
    ADD COLUMN asked_at      timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN reminded_at   timestamptz,
    -- Når lederen fikk vite at det ikke kom noe svar.
    ADD COLUMN escalated_at  timestamptz;
UPDATE callout_answers a SET asked_at = c.created_at FROM callouts c WHERE c.id = a.callout_id;
GRANT DELETE ON callout_answers TO spjelkdrift_app;

-- Rutene i utkallet og hvem som er spurt om hver av dem.
CREATE TABLE callout_routes (
    callout_id       uuid NOT NULL,
    organization_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    route_id         uuid NOT NULL,
    user_id          uuid REFERENCES users (id) ON DELETE SET NULL,
    PRIMARY KEY (callout_id, route_id),
    FOREIGN KEY (organization_id, callout_id) REFERENCES callouts (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX callout_routes_route_idx ON callout_routes (route_id);

GRANT SELECT, INSERT, UPDATE ON callout_routes TO spjelkdrift_app;
ALTER TABLE callout_routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON callout_routes
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

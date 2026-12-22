-- Hjelp en kollega: en sjåfør spør om å få kjøre med på en annens rute. Når kollegaen godtar, starter
-- hjelperen sin egen tur på samme rute, og de to ser hva den andre har gjort.
CREATE TABLE trip_helpers (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    trip_id          uuid NOT NULL,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status           text NOT NULL DEFAULT 'venter' CHECK (status IN ('venter', 'godtatt', 'avslatt')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (trip_id, user_id),
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX trip_helpers_org_idx ON trip_helpers (organization_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON trip_helpers TO spjelkdrift_app;
ALTER TABLE trip_helpers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON trip_helpers
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Turen denne turen hjelper til på.
ALTER TABLE trips ADD COLUMN helps_trip_id uuid;
ALTER TABLE trips ADD FOREIGN KEY (organization_id, helps_trip_id)
    REFERENCES trips (organization_id, id) ON DELETE SET NULL (helps_trip_id);
CREATE INDEX trips_helps_idx ON trips (helps_trip_id) WHERE helps_trip_id IS NOT NULL;

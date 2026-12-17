-- Bygget: etasjer, utstyrstyper og enheter med plassering og historikk.
--
-- En utstyrstype er en sjekklistemal med `equipment_type` («Slange», «Slukker»): typen bestemmer
-- sjekklisten og hvor ofte enhetene kontrolleres. Enhetene er vanlige objekter med etasje og type, så
-- oppgaver, avvik, QR og historikk virker som før.

CREATE TABLE site_floors (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id          uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    -- Rekkefølgen i tabellen og i runden, fra øverst til nederst slik brukeren skrev dem.
    sort_order       int NOT NULL DEFAULT 0,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX site_floors_name_idx ON site_floors (site_id, lower(name));

ALTER TABLE checklist_templates
    ADD COLUMN equipment_type text CHECK (equipment_type IS NULL OR length(trim(equipment_type)) > 0),
    -- Hvor ofte enheter av typen kontrolleres. Kvartalsvis (3) er standard.
    ADD COLUMN interval_months int CHECK (interval_months BETWEEN 1 AND 60);
CREATE UNIQUE INDEX checklist_templates_type_idx ON checklist_templates (organization_id, lower(equipment_type))
    WHERE equipment_type IS NOT NULL AND archived_at IS NULL;

ALTER TABLE objects
    ADD COLUMN floor_id uuid REFERENCES site_floors(id) ON DELETE SET NULL,
    -- Utstyrstypen (malen) enheten hører til.
    ADD COLUMN template_id uuid REFERENCES checklist_templates(id) ON DELETE SET NULL,
    -- Rekkefølgen i runden innen etasjen.
    ADD COLUMN round_order int,
    -- Plassering på etasjens tegning, i meter fra tegningens nullpunkt. Meter i stedet for piksler, så en
    -- ny tegning (plassert med to ankerpunkter) beholder plasseringene.
    ADD COLUMN pos_x_m double precision,
    ADD COLUMN pos_y_m double precision;
CREATE INDEX objects_floor_idx ON objects (floor_id);

-- Hva som har skjedd med en enhet: lagt til, flyttet, byttet, fjernet, finnes ikke, gjenopprettet.
-- Id-en lages av appen, så samme hendelse sendt flere ganger fra køen lagres én gang.
CREATE TABLE object_events (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    object_id        uuid NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
    kind             text NOT NULL
                     CHECK (kind IN ('lagt_til', 'flyttet', 'byttet', 'fjernet', 'finnes_ikke', 'gjenopprettet')),
    note             text,
    -- Ny plassering ved «flyttet».
    floor_id         uuid REFERENCES site_floors(id) ON DELETE SET NULL,
    pos_x_m          double precision,
    pos_y_m          double precision,
    -- Avviket som ble laget ved «finnes ikke».
    deviation_id     uuid REFERENCES deviations(id) ON DELETE SET NULL,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX object_events_object_idx ON object_events (object_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON site_floors, object_events TO spjelkdrift_app;
ALTER TABLE site_floors ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON site_floors USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE object_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON object_events
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

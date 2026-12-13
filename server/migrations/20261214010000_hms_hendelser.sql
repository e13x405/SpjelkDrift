-- HMS (modul hms): uønskede hendelser (RUH). Alle ansatte kan melde fra mobilen, også uten dekning
-- (id-en lages av appen). Administrator og driftsleder følger opp med årsak, tiltak, ansvarlig og frist.
-- Kan inneholde opplysninger om skader, så andre enn ledelsen ser bare det de selv har meldt.
CREATE TABLE incidents (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    kind             text NOT NULL CHECK (kind IN ('personskade', 'nestenulykke', 'materiellskade', 'miljo', 'annet')),
    title            text NOT NULL CHECK (length(trim(title)) > 0),
    description      text,
    occurred_at      timestamptz NOT NULL,
    site_id          uuid REFERENCES sites(id) ON DELETE SET NULL,
    -- Fritt sted når det ikke er et av stedene, for eksempel «Rv. 4 ved Gran».
    location         text,
    lat              double precision,
    lon              double precision,
    -- Hva som ble gjort med en gang.
    immediate_action text,
    -- Personskade som førte til fravær ut over skadedagen.
    absence          boolean NOT NULL DEFAULT false,
    status           text NOT NULL DEFAULT 'apen' CHECK (status IN ('apen', 'lukket')),
    responsible_id   uuid REFERENCES users(id) ON DELETE SET NULL,
    due_date         date,
    cause            text,
    measures         text,
    reported_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    reported_at      timestamptz NOT NULL DEFAULT now(),
    closed_at        timestamptz,
    closed_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    closing_note     text,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incidents_org_time_idx ON incidents (organization_id, occurred_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON incidents TO spjelkdrift_app;
ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON incidents
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check
    CHECK (entity IN ('agreement', 'organization', 'task', 'deviation', 'site', 'incident'));

-- Maskiner og kjøretøy: hjullastere, traktorer, biler. Teller (timer eller km) føres fra telefonen,
-- og service og EU-kontroll varsles når de nærmer seg. Ikke modul-sperret: alle som har maskiner trenger det.
CREATE TABLE equipment (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name                 text NOT NULL CHECK (length(trim(name)) > 0),
    -- Fri kategori, for eksempel «Hjullaster» eller «Pickup».
    category             text,
    reg_number           text,
    model_year           int CHECK (model_year BETWEEN 1950 AND 2100),
    -- Hva telleren måler: driftstimer eller kilometer. NULL når maskinen ikke har teller.
    meter_unit           text CHECK (meter_unit IN ('timer', 'km')),
    meter_value          double precision CHECK (meter_value >= 0),
    meter_read_at        timestamptz,
    -- Service hver N timer/km, og telleren ved siste service.
    service_interval     int CHECK (service_interval > 0),
    last_service_meter   double precision CHECK (last_service_meter >= 0),
    last_service_on      date,
    -- Eller service innen en dato (for maskiner uten teller, eller årlig service).
    next_service_on      date,
    eu_control_due       date,
    -- Fører som vanligvis bruker maskinen.
    driver_id            uuid REFERENCES users(id) ON DELETE SET NULL,
    notes                text,
    archived_at          timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX equipment_org_idx ON equipment (organization_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON equipment TO spjelkdrift_app;
ALTER TABLE equipment ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON equipment
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Historikk: avlesninger av telleren og utført service.
CREATE TABLE equipment_log (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    equipment_id     uuid NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
    kind             text NOT NULL CHECK (kind IN ('avlesning', 'service')),
    meter_value      double precision CHECK (meter_value >= 0),
    note             text,
    happened_at      timestamptz NOT NULL,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX equipment_log_idx ON equipment_log (equipment_id, happened_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON equipment_log TO spjelkdrift_app;
ALTER TABLE equipment_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON equipment_log
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

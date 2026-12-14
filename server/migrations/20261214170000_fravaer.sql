-- Fravær i timer-modulen: ferie, sykdom, egenmelding, avspasering og permisjon, fra og med til og med
-- en dato. Den ansatte fører selv, driftsleder godkjenner (som timer). id kan lages av appen.
CREATE TABLE absences (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind             text NOT NULL CHECK (kind IN ('ferie', 'sykdom', 'egenmelding', 'avspasering', 'permisjon')),
    from_date        date NOT NULL,
    to_date          date NOT NULL,
    -- Timer per dag ved delvis fravær. NULL = hele dager.
    hours_per_day    numeric(4,2) CHECK (hours_per_day IS NULL OR (hours_per_day > 0 AND hours_per_day <= 24)),
    note             text CHECK (note IS NULL OR length(note) <= 1000),
    status           text NOT NULL DEFAULT 'lagret' CHECK (status IN ('lagret', 'godkjent')),
    approved_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    approved_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (to_date >= from_date AND to_date - from_date <= 366)
);
CREATE INDEX absences_org_dates_idx ON absences (organization_id, from_date, to_date);
CREATE INDEX absences_user_idx ON absences (user_id, from_date);

GRANT SELECT, INSERT, UPDATE, DELETE ON absences TO spjelkdrift_app;
ALTER TABLE absences ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON absences
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

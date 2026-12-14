-- Lønnsarter per bedrift, normal arbeidsdag og lønnsart på timeføringer.

CREATE TABLE wage_types (
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 20),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    kind text NOT NULL CHECK (kind IN ('normal', 'overtid50', 'overtid100', 'tillegg')),
    sort integer NOT NULL DEFAULT 0,
    PRIMARY KEY (organization_id, code)
);

ALTER TABLE wage_types ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wage_types
    USING (organization_id = app_org_id())
    WITH CHECK (organization_id = app_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON wage_types TO spjelkdrift_app;

-- 7,5 timer er vanlig normalarbeidsdag (37,5 t i uka).
ALTER TABLE organizations ADD COLUMN normal_day_minutes integer NOT NULL DEFAULT 450
    CHECK (normal_day_minutes BETWEEN 60 AND 1440);

-- Ingen fremmednøkkel: en lønnsart kan tas bort fra lista uten at gamle føringer endres.
ALTER TABLE time_entries ADD COLUMN wage_type_code text CHECK (char_length(wage_type_code) <= 20);

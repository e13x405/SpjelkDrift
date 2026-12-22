-- Info til sjåføren om stedet: punkter i kartet (kummer, fartshumper, kanter, hvor snøen skal) og portkode.
CREATE TABLE site_points (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id          uuid NOT NULL,
    kind             text NOT NULL CHECK (kind IN ('kum', 'fartshump', 'kant', 'hinder', 'snoplass')),
    position         geometry(Point, 4326) NOT NULL,
    note             text CHECK (length(note) <= 200),
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX site_points_site_idx ON site_points (organization_id, site_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_points TO spjelkdrift_app;
ALTER TABLE site_points ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON site_points
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Portkoder ligger i en egen tabell, ikke på `sites`, så de aldri følger med når stedet leses, eksporteres
-- eller føres i endringsloggen.
CREATE TABLE site_access_codes (
    site_id          uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code             text NOT NULL CHECK (length(code) BETWEEN 1 AND 100),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX site_access_codes_org_idx ON site_access_codes (organization_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_access_codes TO spjelkdrift_app;
ALTER TABLE site_access_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON site_access_codes
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

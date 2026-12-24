-- Ikke alle bommer åpnes med en kode. Noen trenger et kort, og noen åpnes ved å ringe et nummer der bare
-- registrerte telefoner slipper inn. Alt ligger sammen med koden, bak de samme reglene for hvem som ser det.
ALTER TABLE site_access_codes ALTER COLUMN code DROP NOT NULL;
ALTER TABLE site_access_codes
    ADD COLUMN card text CHECK (length(card) BETWEEN 1 AND 100),
    ADD COLUMN phone text CHECK (length(phone) BETWEEN 3 AND 30),
    -- Bare de i site_access_people har kortet eller er registrert på nummeret.
    ADD COLUMN restricted boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT site_access_codes_not_empty CHECK (num_nonnulls(code, card, phone) > 0);

CREATE TABLE site_access_people (
    site_id          uuid NOT NULL REFERENCES site_access_codes (site_id) ON DELETE CASCADE,
    user_id          uuid NOT NULL,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    PRIMARY KEY (site_id, user_id),
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id) ON DELETE CASCADE,
    -- Den som slutter, mister tilgangen her også.
    FOREIGN KEY (organization_id, user_id) REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX site_access_people_member_idx ON site_access_people (organization_id, user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_access_people TO spjelkdrift_app;
ALTER TABLE site_access_people ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON site_access_people
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Hurtiglenker på «I dag»: egne snarveier til f.eks. SD-anlegg eller andre systemer. Bedriften kan ha felles
-- lenker (user_id er tomt), og hver ansatt kan ha egne. Av/på gjelder for hele bedriften, og for hver enkelt.
CREATE TABLE quick_links (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid REFERENCES users(id) ON DELETE CASCADE,
    label            text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
    url              text NOT NULL CHECK (length(url) <= 2000 AND url ~* '^https?://'),
    sort_order       int NOT NULL DEFAULT 0,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quick_links_org_idx ON quick_links (organization_id, user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON quick_links TO spjelkdrift_app;
ALTER TABLE quick_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON quick_links
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Av/på for hele bedriften. På som standard.
ALTER TABLE organizations ADD COLUMN quick_links_enabled boolean NOT NULL DEFAULT true;

-- Av/på for hver enkelt. Ingen rad betyr på.
CREATE TABLE quick_link_prefs (
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    enabled          boolean NOT NULL,
    PRIMARY KEY (organization_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON quick_link_prefs TO spjelkdrift_app;
ALTER TABLE quick_link_prefs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON quick_link_prefs
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

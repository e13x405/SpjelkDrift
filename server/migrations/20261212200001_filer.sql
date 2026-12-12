-- Filer (først avtale-PDF-er). Lagres i PostgreSQL: små filer, kundeskille med RLS og med i den
-- nattlige backupen uten noe ekstra å drifte. Store filer som bilder kan flyttes til disk/S3 senere.
CREATE TABLE files (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- Hva filen hører til. Foreløpig bare prisavtaler.
    entity           text NOT NULL CHECK (entity IN ('agreement')),
    entity_id        uuid NOT NULL,
    -- opplastet = egen avtale lastet opp, generert = laget av SpjelkDrift.
    kind             text NOT NULL CHECK (kind IN ('opplastet', 'generert')),
    filename         text NOT NULL CHECK (length(trim(filename)) > 0),
    content_type     text NOT NULL,
    size_bytes       int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10 * 1024 * 1024),
    sha256           bytea NOT NULL,
    data             bytea NOT NULL,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_entity_idx ON files (entity, entity_id);
-- Innholdet er allerede komprimert (PDF), så ingen vits i at PostgreSQL prøver igjen.
ALTER TABLE files ALTER COLUMN data SET STORAGE EXTERNAL;

GRANT SELECT, INSERT, UPDATE, DELETE ON files TO spjelkdrift_app;
ALTER TABLE files ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON files USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

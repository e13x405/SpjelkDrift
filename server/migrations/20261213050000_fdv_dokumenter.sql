-- FDV-dokumenter per sted: bruksanvisninger, tegninger, samsvarserklæringer og rapporter fra
-- fagkontroller (el-kontroll, heis, sprinkler). Kan knyttes til et objekt og ha en utløpsdato,
-- så driftsleder ser hva som må fornyes.
ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check
    CHECK (entity IN ('agreement', 'organization', 'task', 'deviation', 'site'));
ALTER TABLE files DROP CONSTRAINT files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check
    CHECK (kind IN ('opplastet', 'generert', 'signert', 'logo', 'bilde', 'dokument'));
ALTER TABLE files ADD COLUMN title text;
ALTER TABLE files ADD COLUMN category text;
ALTER TABLE files ADD COLUMN valid_until date;
ALTER TABLE files ADD COLUMN object_id uuid REFERENCES objects(id) ON DELETE SET NULL;
CREATE INDEX files_valid_until_idx ON files (organization_id, valid_until) WHERE valid_until IS NOT NULL;

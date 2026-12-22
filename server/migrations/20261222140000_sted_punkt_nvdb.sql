-- Punkter hentet som forslag fra Nasjonal vegdatabank (NVDB). Id-en gjør at samme objekt ikke foreslås to ganger,
-- og viser hvilke punkter som må krediteres.
ALTER TABLE site_points ADD COLUMN nvdb_id bigint;
CREATE UNIQUE INDEX site_points_nvdb_idx ON site_points (site_id, nvdb_id) WHERE nvdb_id IS NOT NULL;

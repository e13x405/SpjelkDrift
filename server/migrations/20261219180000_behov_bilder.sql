-- Bilder på behov i vedlikeholdsplanen (maintenance_needs).
ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check
    CHECK (entity IN ('agreement', 'organization', 'task', 'deviation', 'site', 'incident', 'floor', 'maintenance_need'));

-- Bilder sjåføren tar på brøyteturen. Selve bildet ligger i files (entity = 'trip', entity_id = turen).
-- Stedet avgjør hvilken kundes turrapport bildet kan være med i. Uten sted er det tatt underveis, og er bare internt.
ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check
    CHECK (entity IN ('agreement', 'organization', 'task', 'deviation', 'site', 'incident', 'floor', 'maintenance_need',
                      'trip'));

CREATE TABLE trip_photos (
    file_id          uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    trip_id          uuid NOT NULL,
    site_id          uuid,
    -- Fra telefonen, så tiden er riktig også når bildet sendes senere.
    taken_at         timestamptz NOT NULL,
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id) ON DELETE SET NULL (site_id)
);
CREATE INDEX trip_photos_trip_idx ON trip_photos (trip_id, taken_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON trip_photos TO spjelkdrift_app;
ALTER TABLE trip_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON trip_photos
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

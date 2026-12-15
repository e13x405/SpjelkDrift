-- Aktivitet på brøyteturen: brøyting, strøing, høvling, bortkjøring av snø eller annet.
-- Sjåføren velger aktivitet når turen starter og kan bytte underveis. Hvert bytte er en rad,
-- så besøk og timer får aktiviteten som gjaldt da bilen var på stedet.
CREATE TABLE trip_activities (
    organization_id  uuid NOT NULL,
    trip_id          uuid NOT NULL,
    -- Når aktiviteten begynte. Den varer til neste bytte eller til turen slutter.
    started_at       timestamptz NOT NULL,
    activity         text NOT NULL
                         CHECK (activity IN ('broyting', 'stroing', 'hovling', 'bortkjoring', 'annet')),
    PRIMARY KEY (trip_id, started_at),
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE
);

GRANT SELECT, INSERT, UPDATE, DELETE ON trip_activities TO spjelkdrift_app;
ALTER TABLE trip_activities ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON trip_activities
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Turer fra før var brøyting.
INSERT INTO trip_activities (organization_id, trip_id, started_at, activity)
SELECT organization_id, id, started_at, 'broyting' FROM trips;

-- Timer fra en tur får aktiviteten, så timepris kan gjelde bare én aktivitet.
ALTER TABLE time_entries ADD COLUMN activity text
    CHECK (activity IN ('broyting', 'stroing', 'hovling', 'bortkjoring', 'annet'));
UPDATE time_entries SET activity = 'broyting' WHERE trip_id IS NOT NULL;

-- En prislinje kan gjelde én aktivitet (f.eks. strøing per tur). Tom betyr alle aktiviteter.
ALTER TABLE agreement_lines ADD COLUMN activity text
    CHECK (activity IN ('broyting', 'stroing', 'hovling', 'bortkjoring', 'annet'));

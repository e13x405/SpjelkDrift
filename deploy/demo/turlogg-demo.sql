-- Demodata for Turlogg: ferdige brøyteturer de siste dagene på de eksisterende rutene.
-- Kjøres som databaseeier, mot en demo-organisasjon (ikke mot ekte kundedata):
--   psql "$OWNER_DATABASE_URL" -v org="'Navn på organisasjonen'" -f deploy/demo/turlogg-demo.sql
-- Trenger minst én rute med steder (og stedene må ha posisjon). Kan kjøres på nytt: demoturene
-- (id som begynner på de000000) slettes først. Fjern dem uten å legge inn nye med -v rydd=1.
\if :{?rydd}
\else
\set rydd 0
\endif

BEGIN;

DELETE FROM trips WHERE id::text LIKE 'de000000-%' AND organization_id = (SELECT id FROM organizations WHERE name = :org);

\if :rydd
COMMIT;
\quit
\endif

SELECT set_config('demo.org', :org, true);

DO $demo$
DECLARE
    org_id uuid := (SELECT id FROM organizations WHERE name = current_setting('demo.org'));
    sjaforer uuid[];
    rute record;
    dag int;
    trip uuid;
    sjafor uuid;
    t timestamptz;
    stopp record;
    forrige geometry;
    ankomst timestamptz;
    ferdig timestamptz;
    n int;
    nr int := 0;
BEGIN
    IF org_id IS NULL THEN
        RAISE EXCEPTION 'Fant ingen organisasjon med dette navnet';
    END IF;
    SELECT array_agg(m.user_id ORDER BY (m.role <> 'feltarbeider'), m.created_at) INTO sjaforer
      FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = org_id AND m.role IN ('feltarbeider', 'driftsleder', 'administrator') AND u.disabled_at IS NULL;
    IF sjaforer IS NULL THEN
        RAISE EXCEPTION 'Organisasjonen har ingen brukere som kan kjøre tur';
    END IF;

    FOR rute IN
        SELECT r.id, row_number() OVER (ORDER BY r.created_at) AS nr
          FROM routes r
         WHERE r.organization_id = org_id AND r.archived_at IS NULL
           AND EXISTS (SELECT 1 FROM route_sites rs WHERE rs.route_id = r.id)
         ORDER BY r.created_at LIMIT 3
    LOOP
        FOR dag IN 1..12 LOOP
            -- Noen dager kjøres ikke ruten, så loggen ser ekte ut.
            CONTINUE WHEN (dag * 7 + rute.nr * 3) % 5 = 0;
            nr := nr + 1;
            trip := ('de000000-0000-0000-' || lpad(to_hex(dag), 4, '0') || '-' || lpad(to_hex(rute.nr::int), 12, '0'))::uuid;
            sjafor := sjaforer[1 + ((dag + rute.nr::int) % array_length(sjaforer, 1))];
            t := date_trunc('day', now()) - make_interval(days => dag) + make_interval(hours => 4, mins => 30 + (rute.nr::int * 25) + (dag % 4) * 10);

            INSERT INTO trips (id, organization_id, user_id, route_id, started_at, ended_at, created_at)
            VALUES (trip, org_id, sjafor, rute.id, t, t, t);
            INSERT INTO trip_activities (organization_id, trip_id, started_at, activity)
            VALUES (org_id, trip, t, 'broyting');

            forrige := NULL;
            n := 0;
            FOR stopp IN
                SELECT rs.site_id, s.position FROM route_sites rs JOIN sites s ON s.id = rs.site_id
                 WHERE rs.route_id = rute.id AND rs.organization_id = org_id ORDER BY rs.position
            LOOP
                n := n + 1;
                t := t + make_interval(mins => 3 + (n % 4));
                ankomst := t;
                t := t + make_interval(mins => 5 + (n * dag) % 9);
                ferdig := t;
                -- Kjørelinje fra forrige sted, og et punkt ved ankomst og avreise.
                IF forrige IS NOT NULL THEN
                    FOR k IN 1..3 LOOP
                        INSERT INTO trip_points (organization_id, trip_id, recorded_at, position, accuracy_m, speed_mps)
                        VALUES (org_id, trip, ankomst - make_interval(secs => (4 - k) * 40),
                                ST_LineInterpolatePoint(ST_MakeLine(forrige, stopp.position), k / 4.0), 6, 8)
                        ON CONFLICT DO NOTHING;
                    END LOOP;
                END IF;
                INSERT INTO trip_points (organization_id, trip_id, recorded_at, position, accuracy_m, speed_mps)
                VALUES (org_id, trip, ankomst, stopp.position, 5, 3), (org_id, trip, ferdig, stopp.position, 5, 3)
                ON CONFLICT DO NOTHING;
                INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at, status, status_at)
                VALUES (org_id, trip, stopp.site_id, ankomst, ferdig,
                        CASE WHEN (n + dag) % 11 = 0 THEN 'hoppet_over' ELSE 'ferdig' END, ferdig);
                forrige := stopp.position;
            END LOOP;

            -- Strøing på slutten av noen turer.
            IF dag % 3 = 0 THEN
                INSERT INTO trip_activities (organization_id, trip_id, started_at, activity)
                VALUES (org_id, trip, t - make_interval(mins => 20), 'stroing');
            END IF;
            UPDATE trips SET ended_at = t + interval '4 minutes', last_position = forrige, last_position_at = t
             WHERE id = trip;
        END LOOP;
    END LOOP;
    RAISE NOTICE 'La inn % demoturer', nr;
END
$demo$;

COMMIT;

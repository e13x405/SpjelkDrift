-- Et område i en rute er et sted, ikke bare en tegning: det får navn, kunde, tid og pris, og sjåføren kan krysse det
-- av. Områdene som alt er tegnet i rutene, blir steder på samme plass i kjørerekkefølgen.
DO $$
DECLARE
    v     record;
    sted  uuid;
BEGIN
    FOR v IN
        SELECT rr.organization_id, rr.route_id, rr.step, rr.name, rr.shape, r.name AS rute
          FROM route_roads rr JOIN routes r ON r.id = rr.route_id
         WHERE rr.kind = 'omrade'
         ORDER BY r.archived_at IS NOT NULL, r.created_at, r.id, rr.step, rr.position
    LOOP
        -- Kopierte ruter har samme område flere ganger. Det er ett sted.
        SELECT s.id INTO sted
          FROM sites s
         WHERE s.organization_id = v.organization_id AND s.archived_at IS NULL
           AND ST_AsBinary(s.shape) = ST_AsBinary(v.shape)
         LIMIT 1;

        -- Er området tegnet rundt et sted på ruta som bare er et punkt, er det stedet sitt. Sjåførappen har
        -- regnet det slik hele tiden, med samme avstand.
        IF sted IS NULL THEN
            SELECT s.id INTO sted
              FROM route_sites rs JOIN sites s ON s.id = rs.site_id
             WHERE rs.route_id = v.route_id AND s.archived_at IS NULL
               AND (s.shape IS NULL OR GeometryType(s.shape) = 'POINT')
               AND ST_DWithin(s.position::geography, v.shape::geography, 30)
             ORDER BY ST_Distance(s.position::geography, v.shape::geography), rs.step
             LIMIT 1;
            UPDATE sites SET shape = v.shape WHERE id = sted;
        END IF;

        IF sted IS NULL THEN
            INSERT INTO sites (organization_id, name, kind, position, shape)
            VALUES (v.organization_id, COALESCE(NULLIF(trim(v.name), ''), 'Område på ' || v.rute), 'parkering',
                    COALESCE(ST_PointOnSurface(v.shape), ST_Centroid(v.shape)), v.shape)
            RETURNING id INTO sted;
        END IF;

        INSERT INTO route_sites (organization_id, route_id, site_id, position, step)
        VALUES (v.organization_id, v.route_id, sted, v.step, v.step)
        ON CONFLICT (route_id, site_id) DO NOTHING;
    END LOOP;
END $$;

-- `position` er plassen blant stedene og følger kjørerekkefølgen.
UPDATE route_sites r
   SET position = x.n
  FROM (SELECT route_id, site_id, (row_number() OVER (PARTITION BY route_id ORDER BY step, position))::int AS n
          FROM route_sites
         WHERE route_id IN (SELECT route_id FROM route_roads WHERE kind = 'omrade')) x
 WHERE r.route_id = x.route_id AND r.site_id = x.site_id;

DELETE FROM route_roads WHERE kind = 'omrade';
ALTER TABLE route_roads DROP CONSTRAINT route_roads_kind_check;
ALTER TABLE route_roads ADD CONSTRAINT route_roads_kind_check CHECK (kind IN ('jobb', 'transport'));

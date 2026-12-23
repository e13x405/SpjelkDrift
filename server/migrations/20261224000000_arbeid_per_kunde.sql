-- Hva kunden skal ha: brøyting, strøing eller begge deler. Stedet følger kunden, men kan ha sitt eget valg.
-- Når sjåføren velger brøyting eller strøing, er bare stedene som skal ha det, med på turen.
ALTER TABLE customers ADD COLUMN work text NOT NULL DEFAULT 'begge'
    CHECK (work IN ('begge', 'broyting', 'stroing'));
ALTER TABLE sites ADD COLUMN work text NOT NULL DEFAULT 'som_kunden'
    CHECK (work IN ('som_kunden', 'begge', 'broyting', 'stroing'));

-- Det som gjelder for stedet, når kunden er tatt med. Sted uten kunde: begge deler.
CREATE FUNCTION site_work(site text, customer text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    RETURN CASE WHEN site = 'som_kunden' THEN COALESCE(customer, 'begge') ELSE site END;

-- Skal et sted med dette valget være med når aktiviteten er denne? Høvling, bortkjøring og annet gjelder alle.
CREATE FUNCTION work_includes(work text, activity text) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    RETURN work = 'begge' OR activity IS NULL OR activity NOT IN ('broyting', 'stroing') OR activity = work;

-- Rutens steder slik de gjelder for turen. Er aktiviteten byttet underveis, er stedene for begge med.
-- security_invoker: radnivåsikkerheten gjelder den som spør, ikke eieren av visningen.
CREATE VIEW trip_route_sites WITH (security_invoker = true) AS
SELECT t.id AS trip_id, rs.route_id, rs.site_id, rs.position
  FROM trips t
  JOIN route_sites rs ON rs.route_id = t.route_id
  JOIN sites s ON s.id = rs.site_id
  LEFT JOIN customers c ON c.id = s.customer_id
 WHERE NOT EXISTS (SELECT 1 FROM trip_activities a WHERE a.trip_id = t.id)
    OR EXISTS (SELECT 1 FROM trip_activities a
                WHERE a.trip_id = t.id AND work_includes(site_work(s.work, c.work), a.activity));

GRANT SELECT ON trip_route_sites TO spjelkdrift_app;

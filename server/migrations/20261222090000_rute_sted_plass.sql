-- Ruter der stedene er dratt om etter «steg» kom, har fortsatt gammel `position`. Sjåførappen, eksporten
-- og rapportene sorterer på `position`, så den settes lik kjørerekkefølgen.
UPDATE route_sites r
   SET position = x.n
  FROM (SELECT route_id, site_id, (row_number() OVER (PARTITION BY route_id ORDER BY step, position))::int AS n
          FROM route_sites) x
 WHERE r.route_id = x.route_id AND r.site_id = x.site_id;

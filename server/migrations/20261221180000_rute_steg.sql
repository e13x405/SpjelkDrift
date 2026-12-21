-- Én felles rekkefølge for steder og veiroder i en rute («steg»), slik at en rute kan gå
-- sted, vei, sted, transport, sted. Stedenes `position` og veirodenes `position` gjelder fortsatt innen hver slag.
ALTER TABLE route_sites ADD COLUMN step int;
ALTER TABLE route_roads ADD COLUMN step int;
UPDATE route_sites SET step = position;
UPDATE route_roads r
   SET step = r.position + (SELECT count(*) FROM route_sites s WHERE s.route_id = r.route_id);
ALTER TABLE route_sites ALTER COLUMN step SET NOT NULL;
ALTER TABLE route_roads ALTER COLUMN step SET NOT NULL;
ALTER TABLE route_sites ALTER COLUMN step SET DEFAULT 0;
ALTER TABLE route_roads ALTER COLUMN step SET DEFAULT 0;

-- Fartshumper og kummer fra Nasjonal vegdatabank (NVDB) legges på stedene av seg selv, ikke bekreftet.
-- Lederen kan bekrefte eller skjule dem. Skjulte rader blir liggende, så de ikke kommer tilbake ved neste henting.
ALTER TABLE site_points
    ADD COLUMN confirmed boolean NOT NULL DEFAULT true,
    ADD COLUMN hidden    boolean NOT NULL DEFAULT false;

-- Når stedet skal hentes for neste gang. Nye steder, og alle som finnes i dag, står klare med en gang.
ALTER TABLE sites ADD COLUMN nvdb_next_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX sites_nvdb_next_idx ON sites (nvdb_next_at) WHERE archived_at IS NULL;

CREATE FUNCTION sted_flyttet() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.position IS DISTINCT FROM OLD.position OR NEW.shape IS DISTINCT FROM OLD.shape THEN
        NEW.nvdb_next_at := now();
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER sted_flyttet BEFORE UPDATE OF position, shape ON sites
    FOR EACH ROW EXECUTE FUNCTION sted_flyttet();

-- SECURITY DEFINER: arbeideren gjelder alle organisasjoner. Gir bare id-er; punktene skrives under RLS.
CREATE FUNCTION steder_uten_vegdata(antall int) RETURNS TABLE (org_id uuid, site_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
    AS $$
    SELECT s.organization_id, s.id
      FROM sites s
      JOIN organization_modules m ON m.organization_id = s.organization_id AND m.module = 'sesongdrift' AND m.enabled
     WHERE s.archived_at IS NULL AND s.nvdb_next_at <= now()
     ORDER BY s.nvdb_next_at
     LIMIT antall
$$;
REVOKE ALL ON FUNCTION steder_uten_vegdata(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION steder_uten_vegdata(int) TO spjelkdrift_app;

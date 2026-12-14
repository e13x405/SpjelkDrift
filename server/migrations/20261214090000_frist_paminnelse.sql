-- Påminnelse om utløp: administrator og driftsleder får én push når en prisavtale eller et FDV-dokument
-- (for eksempel en servicerapport eller et sertifikat) har 30 dager eller mindre igjen. Hver avtale og hvert
-- dokument varsles én gang; flytter man datoen, varsles det på nytt. Jobbkøen kaller funksjonen hver time.
ALTER TABLE agreements ADD COLUMN expiry_reminded_for date;
ALTER TABLE files ADD COLUMN expiry_reminded_for date;

-- idag kan settes i tester; ellers dagens dato i norsk tid.
CREATE FUNCTION utlop_paminnelser(fra_time int DEFAULT 8, idag date DEFAULT NULL) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    mottakere uuid[];
    deler text[];
    sendt bigint := 0;
    today date := COALESCE(idag, (now() AT TIME ZONE 'Europe/Oslo')::date);
BEGIN
    IF idag IS NULL AND extract(hour FROM now() AT TIME ZONE 'Europe/Oslo') < fra_time THEN
        RETURN 0;
    END IF;
    FOR r IN
        WITH avtaler AS (
            UPDATE agreements a SET expiry_reminded_for = a.valid_to
             WHERE a.archived_at IS NULL AND a.valid_to BETWEEN today AND today + 30
               AND a.expiry_reminded_for IS DISTINCT FROM a.valid_to
            RETURNING a.organization_id, a.name, a.valid_to, a.customer_id
        ), dokumenter AS (
            UPDATE files f SET expiry_reminded_for = f.valid_until
             WHERE f.kind = 'dokument' AND f.valid_until BETWEEN today AND today + 30
               AND f.expiry_reminded_for IS DISTINCT FROM f.valid_until
            RETURNING f.organization_id, f.filename, f.valid_until
        ), alle AS (
            SELECT a.organization_id, 'avtale' AS slag,
                   c.name || ': ' || a.name || ' (' || to_char(a.valid_to, 'DD.MM') || ')' AS tekst, a.valid_to AS dato
              FROM avtaler a JOIN customers c ON c.id = a.customer_id
            UNION ALL
            SELECT d.organization_id, 'dokument', d.filename || ' (' || to_char(d.valid_until, 'DD.MM') || ')',
                   d.valid_until
              FROM dokumenter d
        )
        SELECT organization_id,
               count(*) FILTER (WHERE slag = 'avtale') AS avtaler,
               count(*) FILTER (WHERE slag = 'dokument') AS dokumenter,
               array_agg(tekst ORDER BY dato) AS tekster
          FROM alle GROUP BY organization_id
    LOOP
        SELECT array_agg(DISTINCT m.user_id) INTO mottakere
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = r.organization_id AND u.disabled_at IS NULL
           AND m.role IN ('administrator', 'driftsleder');
        CONTINUE WHEN mottakere IS NULL;
        deler := ARRAY[]::text[];
        IF r.avtaler > 0 THEN
            deler := deler || (r.avtaler || CASE WHEN r.avtaler = 1 THEN ' avtale' ELSE ' avtaler' END);
        END IF;
        IF r.dokumenter > 0 THEN
            deler := deler || (r.dokumenter || CASE WHEN r.dokumenter = 1 THEN ' dokument' ELSE ' dokumenter' END);
        END IF;
        INSERT INTO jobs (organization_id, kind, payload)
        VALUES (r.organization_id, 'push', jsonb_build_object(
            'user_ids', to_jsonb(mottakere),
            'title', array_to_string(deler, ' og ') || ' utløper snart',
            'body', array_to_string(r.tekster[1:3], ', ')
                    || CASE WHEN cardinality(r.tekster) > 3
                            THEN ' og ' || (cardinality(r.tekster) - 3) || ' til' ELSE '' END || '.'));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION utlop_paminnelser(int, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION utlop_paminnelser(int, date) TO spjelkdrift_app;

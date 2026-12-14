-- Ukeoppsummering: mandag morgen (fra kl. 7 norsk tid) får administrator og driftsleder én push med hva som
-- ble gjort forrige uke (utførte oppgaver, brøyteturer, nye avvik) og hva som henger etter nå (avvik og
-- oppgaver over fristen). Ingenting sendes når uka var tom og ingenting henger etter. Én gang per uke per
-- bedrift. Jobbkøen kaller funksjonen hver time.
ALTER TABLE organizations ADD COLUMN week_summary_for date;

-- idag kan settes i tester; ellers dagens dato i norsk tid.
CREATE FUNCTION ukeoppsummering(fra_time int DEFAULT 7, idag date DEFAULT NULL) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    mottakere uuid[];
    deler text[];
    etter text[];
    sendt bigint := 0;
    today date := COALESCE(idag, (now() AT TIME ZONE 'Europe/Oslo')::date);
    -- Mandag denne uka og forrige uke.
    denne date := (today - (extract(isodow FROM today)::int - 1));
    forrige date := denne - 7;
    fra timestamptz := (forrige::timestamp AT TIME ZONE 'Europe/Oslo');
    til timestamptz := (denne::timestamp AT TIME ZONE 'Europe/Oslo');
BEGIN
    IF extract(isodow FROM today) <> 1
       OR (idag IS NULL AND extract(hour FROM now() AT TIME ZONE 'Europe/Oslo') < fra_time) THEN
        RETURN 0;
    END IF;
    FOR r IN
        SELECT o.id,
               (SELECT count(*) FROM tasks t WHERE t.organization_id = o.id AND t.status = 'utfort'
                   AND t.completed_at >= fra AND t.completed_at < til) AS utfort,
               (SELECT count(*) FROM trips t WHERE t.organization_id = o.id
                   AND t.started_at >= fra AND t.started_at < til) AS turer,
               (SELECT count(*) FROM deviations d WHERE d.organization_id = o.id
                   AND d.created_at >= fra AND d.created_at < til) AS nye_avvik,
               (SELECT count(*) FROM deviations d WHERE d.organization_id = o.id
                   AND d.status = 'apen' AND d.due_date < today) AS avvik_forfalt,
               (SELECT count(*) FROM tasks t WHERE t.organization_id = o.id
                   AND t.status IN ('apen', 'pagar') AND t.due_date < today) AS oppg_forfalt
          FROM organizations o
         WHERE o.week_summary_for IS DISTINCT FROM denne
         FOR UPDATE OF o SKIP LOCKED
    LOOP
        UPDATE organizations SET week_summary_for = denne WHERE id = r.id;
        CONTINUE WHEN r.utfort + r.turer + r.nye_avvik + r.avvik_forfalt + r.oppg_forfalt = 0;

        SELECT array_agg(DISTINCT m.user_id) INTO mottakere
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = r.id AND u.disabled_at IS NULL
           AND m.role IN ('administrator', 'driftsleder');
        CONTINUE WHEN mottakere IS NULL;

        deler := ARRAY[]::text[];
        IF r.utfort > 0 THEN
            deler := deler || (r.utfort || CASE WHEN r.utfort = 1 THEN ' oppgave' ELSE ' oppgaver' END || ' utført');
        END IF;
        IF r.turer > 0 THEN
            deler := deler || (r.turer || CASE WHEN r.turer = 1 THEN ' tur' ELSE ' turer' END);
        END IF;
        IF r.nye_avvik > 0 THEN
            deler := deler || (r.nye_avvik || ' nye avvik');
        END IF;
        etter := ARRAY[]::text[];
        IF r.avvik_forfalt > 0 THEN
            etter := etter || (r.avvik_forfalt || ' avvik');
        END IF;
        IF r.oppg_forfalt > 0 THEN
            etter := etter || (r.oppg_forfalt || CASE WHEN r.oppg_forfalt = 1 THEN ' oppgave' ELSE ' oppgaver' END);
        END IF;

        INSERT INTO jobs (organization_id, kind, payload)
        VALUES (r.id, 'push', jsonb_build_object(
            'user_ids', to_jsonb(mottakere),
            'title', 'Uka som gikk',
            'body', CASE WHEN cardinality(deler) > 0
                         THEN 'Forrige uke: ' || array_to_string(deler, ', ') || '.' ELSE 'Rolig uke.' END
                    || CASE WHEN cardinality(etter) > 0
                            THEN ' Over fristen nå: ' || array_to_string(etter, ' og ') || '.' ELSE '' END,
            'path', CASE WHEN r.avvik_forfalt > 0 THEN '/apne-avvik' ELSE '/oppgaver' END));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION ukeoppsummering(int, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ukeoppsummering(int, date) TO spjelkdrift_app;

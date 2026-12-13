-- Morgenpåminnelse: hver ansatt som har oppgaver med frist i dag eller tidligere, eller avvik de er
-- ansvarlige for som har passert fristen, får én push om morgenen (fra kl. 7 norsk tid). Høyst én gang
-- per dag per bruker og bedrift. Jobbkøen kaller funksjonen hver time.
ALTER TABLE memberships ADD COLUMN reminded_on date;

CREATE FUNCTION oppgave_paminnelser(fra_time int DEFAULT 7) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    deler text[];
    sendt bigint := 0;
    today date := (now() AT TIME ZONE 'Europe/Oslo')::date;
BEGIN
    IF extract(hour FROM now() AT TIME ZONE 'Europe/Oslo') < fra_time THEN
        RETURN 0;
    END IF;
    FOR r IN
        SELECT m.organization_id, m.user_id,
               (SELECT count(*) FROM tasks t
                 WHERE t.organization_id = m.organization_id AND t.assigned_to = m.user_id
                   AND t.status IN ('apen', 'pagar') AND t.due_date = today) AS i_dag,
               (SELECT count(*) FROM tasks t
                 WHERE t.organization_id = m.organization_id AND t.assigned_to = m.user_id
                   AND t.status IN ('apen', 'pagar') AND t.due_date < today) AS forfalt,
               (SELECT count(*) FROM deviations d
                 WHERE d.organization_id = m.organization_id AND d.responsible_id = m.user_id
                   AND d.status = 'apen' AND d.due_date < today) AS avvik
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE u.disabled_at IS NULL
           AND m.role NOT IN ('kunde', 'leser')
           AND (m.reminded_on IS NULL OR m.reminded_on < today)
         FOR UPDATE OF m SKIP LOCKED
    LOOP
        UPDATE memberships SET reminded_on = today
         WHERE organization_id = r.organization_id AND user_id = r.user_id;
        CONTINUE WHEN r.i_dag + r.forfalt + r.avvik = 0;

        deler := ARRAY[]::text[];
        IF r.i_dag > 0 THEN
            deler := deler || (r.i_dag || CASE WHEN r.i_dag = 1 THEN ' oppgave' ELSE ' oppgaver' END || ' i dag');
        END IF;
        IF r.forfalt > 0 THEN
            deler := deler || (r.forfalt || CASE WHEN r.forfalt = 1 THEN ' oppgave' ELSE ' oppgaver' END
                               || ' over fristen');
        END IF;
        IF r.avvik > 0 THEN
            deler := deler || (r.avvik || ' avvik'
                               || ' å rette over fristen');
        END IF;

        INSERT INTO jobs (organization_id, kind, payload)
        VALUES (r.organization_id, 'push', jsonb_build_object(
            'user_ids', jsonb_build_array(r.user_id),
            'title', 'God morgen',
            'body', 'Du har ' || array_to_string(deler, ', ') || '.',
            'path', CASE WHEN r.i_dag + r.forfalt = 0 THEN '/apne-avvik' ELSE '/oppgaver' END));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION oppgave_paminnelser(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION oppgave_paminnelser(int) TO spjelkdrift_app;

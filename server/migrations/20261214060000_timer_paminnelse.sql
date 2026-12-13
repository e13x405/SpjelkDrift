-- Påminnelse om timegodkjenning: de første dagene i måneden (fra kl. 8 norsk tid) får administrator og
-- driftsleder én push hvis timeføringer fra forrige måned ikke er godkjent. Bare når timer-modulen er på.
-- Én gang per måned per bedrift. Jobbkøen kaller funksjonen hver time.
ALTER TABLE organizations ADD COLUMN hours_reminded_for date;

-- idag kan settes i tester; ellers dagens dato i norsk tid.
CREATE FUNCTION timer_paminnelser(fra_time int DEFAULT 8, idag date DEFAULT NULL) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    mottakere uuid[];
    sendt bigint := 0;
    today date := COALESCE(idag, (now() AT TIME ZONE 'Europe/Oslo')::date);
    denne date := date_trunc('month', today)::date;
    forrige date := (date_trunc('month', today) - interval '1 month')::date;
    maaned text;
BEGIN
    IF extract(hour FROM now() AT TIME ZONE 'Europe/Oslo') < fra_time OR extract(day FROM today) > 5 THEN
        RETURN 0;
    END IF;
    maaned := (ARRAY['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september',
                     'oktober', 'november', 'desember'])[extract(month FROM forrige)::int];
    FOR r IN
        SELECT o.id,
               (SELECT count(*) FROM time_entries e
                 WHERE e.organization_id = o.id AND e.status = 'lagret'
                   AND (e.started_at AT TIME ZONE 'Europe/Oslo')::date >= forrige
                   AND (e.started_at AT TIME ZONE 'Europe/Oslo')::date < denne) AS venter
          FROM organizations o
          JOIN organization_modules m ON m.organization_id = o.id AND m.module = 'timer' AND m.enabled
         WHERE o.hours_reminded_for IS DISTINCT FROM denne
         FOR UPDATE OF o SKIP LOCKED
    LOOP
        UPDATE organizations SET hours_reminded_for = denne WHERE id = r.id;
        CONTINUE WHEN r.venter = 0;

        SELECT array_agg(DISTINCT m.user_id) INTO mottakere
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = r.id AND u.disabled_at IS NULL
           AND m.role IN ('administrator', 'driftsleder');
        CONTINUE WHEN mottakere IS NULL;

        INSERT INTO jobs (organization_id, kind, payload)
        VALUES (r.id, 'push', jsonb_build_object(
            'user_ids', to_jsonb(mottakere),
            'title', 'Timer til godkjenning',
            'body', r.venter || CASE WHEN r.venter = 1 THEN ' timeføring' ELSE ' timeføringer' END
                    || ' fra ' || maaned || ' venter på godkjenning.'));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION timer_paminnelser(int, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION timer_paminnelser(int, date) TO spjelkdrift_app;

-- Påminnelse om service og EU-kontroll: fast fører, administrator og driftsleder får push når service
-- nærmer seg (10 % av intervallet eller 14 dager) eller EU-kontrollen er innen 30 dager. Høyst én gang
-- i uka per maskin. Jobbkøen kaller funksjonen hver time.
ALTER TABLE equipment ADD COLUMN reminded_on date;

CREATE FUNCTION maskin_paminnelser() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    mottakere uuid[];
    tekst text;
    sendt bigint := 0;
    today date := (now() AT TIME ZONE 'Europe/Oslo')::date;
BEGIN
    FOR r IN
        SELECT e.*,
               (e.service_interval IS NOT NULL AND e.meter_value IS NOT NULL
                AND COALESCE(e.last_service_meter, 0) + e.service_interval - e.meter_value
                    <= e.service_interval * 0.1)
               OR (e.next_service_on IS NOT NULL AND e.next_service_on <= today + 14) AS service_snart,
               e.eu_control_due IS NOT NULL AND e.eu_control_due <= today + 30 AS eu_snart
          FROM equipment e
         WHERE e.archived_at IS NULL
           AND (e.reminded_on IS NULL OR e.reminded_on <= today - 7)
         FOR UPDATE OF e SKIP LOCKED
    LOOP
        CONTINUE WHEN NOT (r.service_snart OR r.eu_snart);

        tekst := CASE
            WHEN r.service_snart AND r.eu_snart THEN r.name || ' trenger service, og EU-kontrollen er ' || to_char(r.eu_control_due, 'DD.MM.YYYY') || '.'
            WHEN r.eu_snart THEN 'EU-kontrollen for ' || r.name || ' er ' || to_char(r.eu_control_due, 'DD.MM.YYYY') || '.'
            ELSE r.name || ' trenger service snart.' END;

        SELECT array_agg(DISTINCT m.user_id) INTO mottakere
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = r.organization_id AND u.disabled_at IS NULL
           AND (m.role IN ('administrator', 'driftsleder') OR m.user_id = r.driver_id);

        IF mottakere IS NOT NULL THEN
            INSERT INTO jobs (organization_id, kind, payload)
            VALUES (r.organization_id, 'push', jsonb_build_object(
                'user_ids', to_jsonb(mottakere),
                'title', 'Maskin',
                'body', tekst,
                'path', '/maskin?id=' || r.id));
            sendt := sendt + 1;
        END IF;
        UPDATE equipment SET reminded_on = today WHERE id = r.id;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION maskin_paminnelser() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION maskin_paminnelser() TO spjelkdrift_app;

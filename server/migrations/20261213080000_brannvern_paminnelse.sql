-- Påminnelse om brannøvelse: når det er over ett år siden siste øvelse i et bygg med brannopplysninger,
-- får brannansvarlig (eller administrator og driftsleder hvis ingen er satt) et push-varsel. Høyst én
-- gang i måneden per bygg. Jobbkøen kaller funksjonen hver time, som lag_planlagte_oppgaver.
ALTER TABLE fire_profiles ADD COLUMN drill_reminded_on date;

CREATE FUNCTION brannvern_paminnelser() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    r record;
    mottakere uuid[];
    sendt bigint := 0;
    today date := (now() AT TIME ZONE 'Europe/Oslo')::date;
BEGIN
    FOR r IN
        SELECT p.site_id, p.organization_id, p.responsible_user_id, s.name AS site_name,
               (SELECT max(d.held_on) FROM fire_drills d WHERE d.site_id = p.site_id) AS last_drill
          FROM fire_profiles p
          JOIN sites s ON s.id = p.site_id
          JOIN organization_modules om
            ON om.organization_id = p.organization_id AND om.module = 'brannvern' AND om.enabled
         WHERE s.archived_at IS NULL
           AND (p.drill_reminded_on IS NULL OR p.drill_reminded_on <= today - 30)
         FOR UPDATE OF p SKIP LOCKED
    LOOP
        CONTINUE WHEN r.last_drill IS NOT NULL AND r.last_drill > today - 365;

        SELECT array_agg(m.user_id) INTO mottakere
          FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = r.organization_id AND u.disabled_at IS NULL
           AND m.role <> 'kunde'
           AND (m.user_id = r.responsible_user_id
                OR (r.responsible_user_id IS NULL AND m.role IN ('administrator', 'driftsleder')));
        -- Brannansvarlig som ikke lenger er medlem: send til ledelsen i stedet.
        IF mottakere IS NULL THEN
            SELECT array_agg(m.user_id) INTO mottakere
              FROM memberships m JOIN users u ON u.id = m.user_id
             WHERE m.organization_id = r.organization_id AND u.disabled_at IS NULL
               AND m.role IN ('administrator', 'driftsleder');
        END IF;

        IF mottakere IS NOT NULL THEN
            INSERT INTO jobs (organization_id, kind, payload)
            VALUES (r.organization_id, 'push', jsonb_build_object(
                'user_ids', to_jsonb(mottakere),
                'title', 'Brannøvelse',
                'body', CASE WHEN r.last_drill IS NULL
                             THEN 'Ingen brannøvelse er ført for ' || r.site_name || '. Hold en og før den i appen.'
                             ELSE 'Det er over ett år siden siste brannøvelse i ' || r.site_name || '.' END,
                'path', '/ovelse'));
            sendt := sendt + 1;
        END IF;
        UPDATE fire_profiles SET drill_reminded_on = today WHERE site_id = r.site_id;
    END LOOP;
    RETURN sendt;
END;
$$;
REVOKE ALL ON FUNCTION brannvern_paminnelser() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION brannvern_paminnelser() TO spjelkdrift_app;

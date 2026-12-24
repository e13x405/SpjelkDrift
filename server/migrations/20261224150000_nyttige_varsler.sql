-- Færre og nyttigere varsler.
--  * «God morgen» er borte: det talte oppgaver, kom hver dag og kunne ikke åpnes på web. Jobben kjøres ikke lenger.
--    Funksjonen oppgave_paminnelser() og memberships.reminded_on står igjen til neste utgivelse, så serveren kan
--    rulles tilbake.
--  * Varsler om noe som hører til en app bedriften ikke har (Bygg, Penger, Mannskap), sendes ikke.
--  * «Uka som gikk» teller avvik meldt fra turene, og oppgaver og avvik på bygg bare med Bygg.
--  * Alle påminnelser har en `path`. Sider som bare finnes på web, skrives `/?web=/turlogg`: mobilappen åpner
--    startsiden, og web åpner siden etter `web=`.
-- Utenom det som er nevnt, er funksjonene like de forrige utgavene.

CREATE FUNCTION har_app(org uuid, app text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT EXISTS (SELECT 1 FROM organization_modules
                        WHERE organization_id = org AND module = app AND enabled)
    $$;
-- Bare påminnelsene under bruker den, og de kjører som eier.
REVOKE ALL ON FUNCTION har_app(uuid, text) FROM PUBLIC;

-- De gamle morgenvarslene fyller bare listen.
DELETE FROM notifications WHERE title = 'God morgen' AND path IN ('/oppgaver', '/apne-avvik');

CREATE OR REPLACE FUNCTION ukeoppsummering(fra_time int DEFAULT 7, idag date DEFAULT NULL) RETURNS bigint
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
               har_app(o.id, 'bygg') AS bygg,
               (SELECT count(*) FROM tasks t WHERE t.organization_id = o.id AND t.status = 'utfort'
                   AND t.completed_at >= fra AND t.completed_at < til) AS utfort,
               (SELECT count(*) FROM trips t WHERE t.organization_id = o.id
                   AND t.started_at >= fra AND t.started_at < til) AS turer,
               (SELECT count(*) FROM trip_photos p WHERE p.organization_id = o.id AND p.kind IS NOT NULL
                   AND p.taken_at >= fra AND p.taken_at < til) AS turavvik,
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
        -- Oppgaver og avvik på bygg vises bare i appen Bygg.
        IF NOT r.bygg THEN
            r.utfort := 0;
            r.nye_avvik := 0;
            r.avvik_forfalt := 0;
            r.oppg_forfalt := 0;
        END IF;
        CONTINUE WHEN r.utfort + r.turer + r.turavvik + r.nye_avvik + r.avvik_forfalt + r.oppg_forfalt = 0;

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
        IF r.turavvik > 0 THEN
            deler := deler || (r.turavvik || ' avvik meldt fra turene');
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
            'path', CASE WHEN r.avvik_forfalt > 0 THEN '/apne-avvik'
                         WHEN r.oppg_forfalt > 0 OR r.turer + r.turavvik = 0 THEN '/oppgaver'
                         ELSE '/?web=/turlogg' END));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;

CREATE OR REPLACE FUNCTION maskin_paminnelser() RETURNS bigint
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
           AND har_app(e.organization_id, 'mannskap')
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

CREATE OR REPLACE FUNCTION timer_paminnelser(fra_time int DEFAULT 8, idag date DEFAULT NULL) RETURNS bigint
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
           AND har_app(o.id, 'penger')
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
                    || ' fra ' || maaned || ' venter på godkjenning.',
            'path', '/godkjenn-timer'));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;

CREATE OR REPLACE FUNCTION brannvern_paminnelser() RETURNS bigint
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
           AND har_app(p.organization_id, 'bygg')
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

CREATE OR REPLACE FUNCTION utlop_paminnelser(fra_time int DEFAULT 8, idag date DEFAULT NULL) RETURNS bigint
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
             WHERE f.kind = 'dokument' AND har_app(f.organization_id, 'bygg') AND f.valid_until BETWEEN today AND today + 30
               AND f.expiry_reminded_for IS DISTINCT FROM f.valid_until
            RETURNING f.organization_id, f.filename, f.valid_until
        ), alle AS (
            SELECT a.organization_id, 'avtale' AS slag,
                   c.name || ': ' || a.name || ' (' || to_char(a.valid_to, 'DD.MM') || ')' AS tekst, a.valid_to AS dato,
                   a.customer_id
              FROM avtaler a JOIN customers c ON c.id = a.customer_id
            UNION ALL
            SELECT d.organization_id, 'dokument', d.filename || ' (' || to_char(d.valid_until, 'DD.MM') || ')',
                   d.valid_until, NULL::uuid
              FROM dokumenter d
        )
        SELECT organization_id,
               count(*) FILTER (WHERE slag = 'avtale') AS avtaler,
               count(*) FILTER (WHERE slag = 'dokument') AS dokumenter,
               array_agg(tekst ORDER BY dato) AS tekster,
               array_agg(DISTINCT customer_id) FILTER (WHERE customer_id IS NOT NULL) AS kunder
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
                            THEN ' og ' || (cardinality(r.tekster) - 3) || ' til' ELSE '' END || '.',
            'path', CASE WHEN cardinality(r.kunder) = 1 THEN '/?web=/kunder/' || r.kunder[1]
                         ELSE '/?web=/kunder' END));
        sendt := sendt + 1;
    END LOOP;
    RETURN sendt;
END;
$$;

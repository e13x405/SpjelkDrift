-- Planer: gjentakende oppgaver (årshjul). For eksempel «Kontroll slukkeutstyr» hver måned,
-- «Rens takrenner» hver høst eller «Bytt ventilasjonsfilter» hvert halvår.
--
-- Jobbkøen kaller lag_planlagte_oppgaver() hver time. Funksjonen lager oppgaven noen dager før
-- forfall (lead_days) og flytter neste forfall fram. Ingen egen planlegger å drifte.

CREATE TABLE task_plans (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    title            text NOT NULL CHECK (length(trim(title)) > 0),
    description      text,
    site_id          uuid REFERENCES sites(id) ON DELETE CASCADE,
    object_id        uuid REFERENCES objects(id) ON DELETE CASCADE,
    template_id      uuid REFERENCES checklist_templates(id) ON DELETE SET NULL,
    assigned_to      uuid REFERENCES users(id) ON DELETE SET NULL,
    module           text,
    interval_unit    text NOT NULL CHECK (interval_unit IN ('dag', 'uke', 'maaned', 'aar')),
    interval_count   int NOT NULL CHECK (interval_count BETWEEN 1 AND 100),
    -- Neste forfallsdato som ikke har fått oppgave ennå.
    next_due         date NOT NULL,
    -- Hvor mange dager før forfall oppgaven dukker opp i appen.
    lead_days        int NOT NULL DEFAULT 7 CHECK (lead_days BETWEEN 0 AND 365),
    active           boolean NOT NULL DEFAULT true,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_plans_due_idx ON task_plans (next_due) WHERE active;

ALTER TABLE tasks ADD COLUMN plan_id uuid REFERENCES task_plans(id) ON DELETE SET NULL;
-- Én oppgave per plan og forfall, så funksjonen trygt kan kjøres flere ganger.
CREATE UNIQUE INDEX tasks_plan_due_idx ON tasks (plan_id, due_date) WHERE plan_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON task_plans TO spjelkdrift_app;
ALTER TABLE task_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON task_plans
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

CREATE FUNCTION plan_interval(unit text, n int) RETURNS interval
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT CASE unit WHEN 'dag' THEN make_interval(days => n)
                           WHEN 'uke' THEN make_interval(weeks => n)
                           WHEN 'maaned' THEN make_interval(months => n)
                           ELSE make_interval(years => n) END $$;

-- Lager oppgaver for planer som har nådd forfall minus lead_days. Med plan_id: bare den planen,
-- og bare i organisasjonen til den som spør (kalles fra API-et rett etter at en plan er lagret).
-- Uten: alle organisasjoner (jobbkøen). Forfall som er mer enn ett intervall gamle hoppes over,
-- så en plan som har stått stille ikke lager en haug med gamle oppgaver.
CREATE FUNCTION lag_planlagte_oppgaver(only_plan uuid DEFAULT NULL) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $$
DECLARE
    p task_plans%ROWTYPE;
    step interval;
    made bigint := 0;
    new_id uuid;
    today date := (now() AT TIME ZONE 'Europe/Oslo')::date;
BEGIN
    FOR p IN
        SELECT * FROM task_plans
         WHERE active
           AND next_due - lead_days <= today
           AND (only_plan IS NULL OR (id = only_plan AND organization_id = app_org_id()))
         FOR UPDATE SKIP LOCKED
    LOOP
        step := plan_interval(p.interval_unit, p.interval_count);
        WHILE p.next_due - p.lead_days <= today LOOP
            IF p.next_due + step > today THEN
                INSERT INTO tasks (organization_id, title, description, site_id, object_id, template_id, checklist,
                                   assigned_to, due_date, source, module, plan_id)
                SELECT p.organization_id, p.title, p.description, p.site_id, p.object_id, p.template_id,
                       COALESCE((SELECT items FROM checklist_templates WHERE id = p.template_id), '[]'::jsonb),
                       p.assigned_to, p.next_due, 'plan', p.module, p.id
                ON CONFLICT DO NOTHING
                RETURNING id INTO new_id;
                IF new_id IS NOT NULL THEN
                    made := made + 1;
                    INSERT INTO audit_log (organization_id, user_id, action, entity, entity_id, after)
                    VALUES (p.organization_id, NULL, 'task.create_from_plan', 'task', new_id::text,
                            jsonb_build_object('plan_id', p.id, 'title', p.title, 'due_date', p.next_due));
                    new_id := NULL;
                END IF;
            END IF;
            p.next_due := (p.next_due + step)::date;
        END LOOP;
        UPDATE task_plans SET next_due = p.next_due WHERE id = p.id;
    END LOOP;
    RETURN made;
END
$$;
REVOKE ALL ON FUNCTION lag_planlagte_oppgaver(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lag_planlagte_oppgaver(uuid) TO spjelkdrift_app;

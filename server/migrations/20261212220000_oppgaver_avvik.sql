-- Kjernen (fase 2): objekter, sjekklistemaler, oppgaver og avvik med bilder.
--
-- Alle modulene bygger på dette: sommerdrift, vedlikehold og brannvern er ulike maler og planer
-- som lager oppgaver på steder og objekter. Avvik følges opp til de er lukket.

-- Ting på et sted som skal kontrolleres eller vedlikeholdes: brannslukker, sluk, lekeplass, port.
CREATE TABLE objects (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id          uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    -- Fri kategori som brukeren velger eller skriver selv, for eksempel «Brannslukker».
    category         text,
    -- Hvor på stedet, for eksempel «2. etasje ved trappen».
    location         text,
    note             text,
    archived_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX objects_site_idx ON objects (site_id);

-- Sjekklistemaler. Punktene ligger som JSON: [{"id": "...", "text": "...", "kind": "sjekk|tekst|tall"}].
CREATE TABLE checklist_templates (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    -- Modulen malen hører til (NULL = kjernen, synlig for alle).
    module           text,
    items            jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array'),
    archived_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    title            text NOT NULL CHECK (length(trim(title)) > 0),
    description      text,
    site_id          uuid REFERENCES sites(id) ON DELETE SET NULL,
    object_id        uuid REFERENCES objects(id) ON DELETE SET NULL,
    template_id      uuid REFERENCES checklist_templates(id) ON DELETE SET NULL,
    -- Kopi av malens punkter da oppgaven ble laget, så senere endringer i malen ikke endrer historikken.
    checklist        jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(checklist) = 'array'),
    -- Svar per punkt: [{"item_id": "...", "ok": true|false|null, "value": "...", "note": "..."}].
    answers          jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(answers) = 'array'),
    assigned_to      uuid REFERENCES users(id) ON DELETE SET NULL,
    due_date         date,
    status           text NOT NULL DEFAULT 'apen' CHECK (status IN ('apen', 'pagar', 'utfort', 'avbrutt')),
    -- Hvor oppgaven kom fra.
    source           text NOT NULL DEFAULT 'manuell' CHECK (source IN ('manuell', 'feilmelding', 'plan')),
    module           text,
    note             text,
    started_at       timestamptz,
    completed_at     timestamptz,
    completed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_org_status_idx ON tasks (organization_id, status, due_date);
CREATE INDEX tasks_assigned_idx ON tasks (assigned_to) WHERE status IN ('apen', 'pagar');
CREATE INDEX tasks_site_idx ON tasks (site_id);

-- Avvik. Id-en lages av appen, så samme avvik kan sendes flere ganger uten dobbel registrering (offline).
CREATE TABLE deviations (
    id                 uuid PRIMARY KEY,
    organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    title              text NOT NULL CHECK (length(trim(title)) > 0),
    description        text,
    severity           text NOT NULL DEFAULT 'middels' CHECK (severity IN ('lav', 'middels', 'hoy')),
    status             text NOT NULL DEFAULT 'apen' CHECK (status IN ('apen', 'lukket')),
    task_id            uuid REFERENCES tasks(id) ON DELETE SET NULL,
    -- Punktet i sjekklisten som avviket gjelder, hvis det kom fra en sjekkliste.
    checklist_item_id  text,
    site_id            uuid REFERENCES sites(id) ON DELETE SET NULL,
    object_id          uuid REFERENCES objects(id) ON DELETE SET NULL,
    responsible_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    due_date           date,
    lat                double precision,
    lon                double precision,
    reported_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    reported_at        timestamptz NOT NULL DEFAULT now(),
    closed_at          timestamptz,
    closed_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    closing_note       text,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deviations_org_status_idx ON deviations (organization_id, status, due_date);
CREATE INDEX deviations_task_idx ON deviations (task_id);
CREATE UNIQUE INDEX deviations_task_item_idx ON deviations (task_id, checklist_item_id)
    WHERE task_id IS NOT NULL AND checklist_item_id IS NOT NULL;

-- Bilder på oppgaver og avvik lagres i files som andre filer.
ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check CHECK (entity IN ('agreement', 'organization', 'task', 'deviation'));
ALTER TABLE files DROP CONSTRAINT files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check CHECK (kind IN ('opplastet', 'generert', 'signert', 'logo', 'bilde'));

GRANT SELECT, INSERT, UPDATE, DELETE ON objects, checklist_templates, tasks, deviations TO spjelkdrift_app;

ALTER TABLE objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON objects USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE checklist_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON checklist_templates
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tasks USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE deviations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON deviations USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

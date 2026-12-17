-- Runden: kontroll av utstyret i et bygg, etasje for etasje, med ett OK-trykk per enhet.
--
-- En runde er ett besøk på stedet. Hver enhet som kontrolleres gir én rad i object_checks, sendt fra appen
-- med en gang (eller fra køen når det er dekning). Id-ene lages av appen, så samme trykk sendt flere ganger
-- lagres én gang. Punktene lagres bare ved avvik; uten punkter var alt i orden.

CREATE TABLE control_rounds (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id          uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    started_at       timestamptz NOT NULL,
    finished_at      timestamptz,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX control_rounds_site_idx ON control_rounds (site_id, started_at DESC);

CREATE TABLE object_checks (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    round_id         uuid NOT NULL REFERENCES control_rounds(id) ON DELETE CASCADE,
    object_id        uuid NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
    -- Utstyrstypen (malen) da enheten ble kontrollert, så punktene kan leses senere.
    template_id      uuid REFERENCES checklist_templates(id) ON DELETE SET NULL,
    -- false når minst ett punkt ble avvik som ikke ble fikset på stedet.
    ok               boolean NOT NULL,
    -- Punktene med avvik (samme form som svar på oppgaver). Tom liste = alt i orden.
    answers          jsonb NOT NULL DEFAULT '[]',
    -- Klokkeslettet på telefonen da enheten ble kontrollert.
    checked_at       timestamptz NOT NULL,
    checked_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX object_checks_object_idx ON object_checks (object_id, checked_at DESC);
CREATE INDEX object_checks_round_idx ON object_checks (round_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON control_rounds, object_checks TO spjelkdrift_app;
ALTER TABLE control_rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON control_rounds
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE object_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON object_checks
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

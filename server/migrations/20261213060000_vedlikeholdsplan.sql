-- Vedlikeholdsplan (modul vedlikehold): tiltak per sted og objekt med planlagt år, anslått kostnad og
-- prioritet, som styret i et borettslag eller sameie trenger for budsjett og langtidsplan. Et tiltak kan
-- bli en oppgave; når oppgaven er utført, er tiltaket utført.
CREATE TABLE maintenance_items (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id            uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    object_id          uuid REFERENCES objects(id) ON DELETE SET NULL,
    title              text NOT NULL CHECK (length(trim(title)) > 0),
    description        text,
    planned_year       int NOT NULL CHECK (planned_year BETWEEN 2000 AND 2100),
    estimated_cost_ore bigint CHECK (estimated_cost_ore >= 0),
    -- 1 = må gjøres (sikkerhet, lovkrav), 2 = bør gjøres (unngå skade), 3 = kan vente.
    priority           int NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
    status             text NOT NULL DEFAULT 'planlagt' CHECK (status IN ('planlagt', 'utfort', 'utsatt')),
    done_on            date,
    actual_cost_ore    bigint CHECK (actual_cost_ore >= 0),
    task_id            uuid REFERENCES tasks(id) ON DELETE SET NULL,
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_items_org_year_idx ON maintenance_items (organization_id, planned_year);
CREATE INDEX maintenance_items_site_idx ON maintenance_items (site_id);
CREATE UNIQUE INDEX maintenance_items_task_idx ON maintenance_items (task_id) WHERE task_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_items TO spjelkdrift_app;
ALTER TABLE maintenance_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON maintenance_items
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

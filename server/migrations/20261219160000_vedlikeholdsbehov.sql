-- Behov i vedlikeholdsplanen (modul vedlikehold): vaktmestere og andre ansatte melder inn noe som bør gjøres
-- senere og koster penger. Det er ikke et avvik (noe som er galt nå). Lederen godkjenner, utsetter eller avslår.
-- Et godkjent behov blir et tiltak i planen (maintenance_items).
CREATE TABLE maintenance_needs (
    id                  uuid PRIMARY KEY,
    organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id             uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    object_id           uuid REFERENCES objects(id) ON DELETE SET NULL,
    title               text NOT NULL CHECK (length(trim(title)) > 0),
    description         text,
    -- 1 = haster, 2 = bør gjøres, 3 = kan vente.
    urgency             int NOT NULL DEFAULT 2 CHECK (urgency BETWEEN 1 AND 3),
    -- Valgfritt anslag fra den som melder, øre eks. mva.
    estimated_cost_ore  bigint CHECK (estimated_cost_ore >= 0),
    status              text NOT NULL DEFAULT 'ny' CHECK (status IN ('ny', 'godkjent', 'utsatt', 'avslatt')),
    reported_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    decided_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    decided_at          timestamptz,
    decision_note       text,
    maintenance_item_id uuid REFERENCES maintenance_items(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_needs_org_status_idx ON maintenance_needs (organization_id, status);

GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_needs TO spjelkdrift_app;
ALTER TABLE maintenance_needs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON maintenance_needs
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

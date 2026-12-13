-- Brannvern (modul brannvern): brannopplysninger per bygg og logg over brannøvelser. Kontrollene selv er
-- vanlige planer og oppgaver med sjekkliste (årshjulet), og funn er vanlige avvik. Alt samles i en
-- brannperm som PDF per bygg, klar for tilsyn.

-- Én rad per sted (bygg). Mangler raden, er ingenting fylt ut ennå.
CREATE TABLE fire_profiles (
    site_id             uuid PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- Brannansvarlig for bygget: en bruker i organisasjonen, eller navn og telefon på en utenfor.
    responsible_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    responsible_name    text,
    responsible_phone   text,
    -- Bruk av bygget, for eksempel «Boligblokk, 24 leiligheter» eller «Kontor og lager».
    usage               text,
    -- Risikoklasse 1–6 etter byggteknisk forskrift (TEK17 § 11-2).
    risk_class          int CHECK (risk_class BETWEEN 1 AND 6),
    -- Hvor mange som normalt er i bygget.
    persons             int CHECK (persons >= 0),
    escape_routes       text,
    meeting_point       text,
    notes               text,
    updated_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fire_profiles_org_idx ON fire_profiles (organization_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON fire_profiles TO spjelkdrift_app;
ALTER TABLE fire_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON fire_profiles
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Brannøvelser: evakuering, slukking, varsling eller gjennomgang av rutiner.
CREATE TABLE fire_drills (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    site_id           uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    held_on           date NOT NULL,
    kind              text NOT NULL CHECK (kind IN ('evakuering', 'slukking', 'varsling', 'gjennomgang')),
    participants      int CHECK (participants >= 0),
    duration_minutes  int CHECK (duration_minutes BETWEEN 0 AND 1440),
    notes             text,
    -- Hva som ikke fungerte, og som bør følges opp.
    findings          text,
    created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fire_drills_site_idx ON fire_drills (site_id, held_on DESC);
CREATE INDEX fire_drills_org_idx ON fire_drills (organization_id, held_on DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON fire_drills TO spjelkdrift_app;
ALTER TABLE fire_drills ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON fire_drills
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

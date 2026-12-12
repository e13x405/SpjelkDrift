-- Plattformen: Emils egen drift av SpjelkDrift, adskilt fra kundenes organisasjoner.
--
-- - Plattform-administratorer er egne brukere med tofaktor (TOTP). De er ikke medlem av kundene.
-- - Support-tilgang: kundens administrator gir tidsbegrenset tilgang. Lesing er standard,
--   endring må kunden tillate og supporten velge bevisst. Alt logges i kundens endringslogg.
-- - Leads fra «Book demo» på nettsiden, med status for oppfølging.

-- Tofaktor. Gjelder alle brukere som har den slått på, og er påkrevd for plattform-administratorer.
ALTER TABLE users
    ADD COLUMN platform_admin  boolean NOT NULL DEFAULT false,
    ADD COLUMN totp_secret     text,     -- base32, som i autentiseringsappen
    ADD COLUMN totp_last_step  bigint,   -- siste brukte kode, så samme kode ikke kan brukes to ganger
    ADD CONSTRAINT platform_admin_needs_totp CHECK (NOT platform_admin OR totp_secret IS NOT NULL);

CREATE FUNCTION app_is_platform_admin() RETURNS boolean
    LANGUAGE sql STABLE
    AS $$ SELECT EXISTS (SELECT 1 FROM users
                          WHERE id = app_user_id() AND platform_admin AND disabled_at IS NULL) $$;

-- Prøveperiode og kundestatus. Kunden ser sin egen (for eksempel «prøveperioden slutter om 12 dager»).
ALTER TABLE organizations
    ADD COLUMN status         text NOT NULL DEFAULT 'kunde' CHECK (status IN ('prove', 'kunde', 'avsluttet')),
    ADD COLUMN trial_ends_at  timestamptz;

-- Plattform-administratoren ser alle organisasjoner og medlemskap (for oversikt og fakturering),
-- men ingen kundedata ellers. Endringer i en organisasjon gjøres i dens egen kontekst og logges der.
CREATE POLICY platform_read ON organizations FOR SELECT USING (app_is_platform_admin());
CREATE POLICY platform_read ON memberships FOR SELECT USING (app_is_platform_admin());

-- Endringslogg for plattformen selv (leads) har ingen organisasjon.
ALTER TABLE audit_log ALTER COLUMN organization_id DROP NOT NULL;
CREATE POLICY platform ON audit_log
    USING (organization_id IS NULL AND app_is_platform_admin())
    WITH CHECK (organization_id IS NULL);

CREATE TABLE support_grants (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    granted_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    allow_write      boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    revoked_at       timestamptz,
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days')
);
CREATE INDEX support_grants_org_idx ON support_grants (organization_id, expires_at DESC);

ALTER TABLE support_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON support_grants
    USING (organization_id = app_org_id())
    WITH CHECK (organization_id = app_org_id());
CREATE POLICY platform_read ON support_grants FOR SELECT USING (app_is_platform_admin());

CREATE TABLE leads (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    company          text NOT NULL CHECK (length(trim(company)) > 0),
    phone            text NOT NULL CHECK (length(trim(phone)) > 0),
    email            text,
    fleet_size       text CHECK (fleet_size IN ('1-5', '6-25', 'over-25', 'kommune')),
    message          text,
    source           text NOT NULL DEFAULT 'nettside',
    status           text NOT NULL DEFAULT 'ny' CHECK (status IN (
                         'ny', 'kontaktet', 'demo_avtalt', 'demo_holdt', 'prove', 'kunde', 'tapt')),
    note             text,
    follow_up_on     date,
    -- Organisasjonen leaden ble til. En lenke, ikke eierskap: leaden er plattformdata, ikke kundedata.
    converted_org_id uuid REFERENCES organizations(id) ON DELETE SET NULL
);
CREATE INDEX leads_status_idx ON leads (status, created_at DESC);

-- Hvem som helst kan sende inn skjemaet, bare plattform-administratoren kan lese og endre.
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
CREATE POLICY public_insert ON leads FOR INSERT WITH CHECK (status = 'ny' AND converted_org_id IS NULL);
CREATE POLICY platform ON leads USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON support_grants, leads TO spjelkdrift_app;

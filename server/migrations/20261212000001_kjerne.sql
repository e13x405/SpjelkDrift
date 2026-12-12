-- Kjernen: organisasjoner, brukere, medlemskap, økter, moduler, endringslogg og jobbkø.
--
-- Kundeskille: alle tabeller med organization_id har radnivåsikkerhet (RLS).
-- Serveren setter app.org_id og app.user_id i hver transaksjon (se server/src/db.rs),
-- og kjører som rollen spjelkdrift_app, som ikke eier tabellene og derfor alltid er underlagt RLS.

-- Utvidelsene lages av init-skriptet i drift (krever superbruker). IF NOT EXISTS gjør at
-- testdatabaser (der vi er superbruker) også får dem.
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS postgis;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'spjelkdrift_app') THEN
        CREATE ROLE spjelkdrift_app NOLOGIN;
    END IF;
EXCEPTION
    -- Parallelle testdatabaser kan prøve å lage rollen samtidig.
    WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO spjelkdrift_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO spjelkdrift_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO spjelkdrift_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO spjelkdrift_app;

-- Hvem som spør, satt per transaksjon. NULL når ikke satt, slik at RLS da ikke slipper noe gjennom.
CREATE FUNCTION app_org_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION app_user_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE TABLE organizations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL CHECK (length(trim(name)) > 0),
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- Brukere er globale: én person kan være med i flere organisasjoner.
-- Leses bare av innloggingskoden (server/src/auth).
CREATE TABLE users (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email          citext NOT NULL UNIQUE,
    name           text NOT NULL,
    password_hash  text,                -- NULL når brukeren bare logger inn med Microsoft/Apple
    created_at     timestamptz NOT NULL DEFAULT now(),
    disabled_at    timestamptz
);

-- Rollene er faste i koden (server/src/roles.rs). Kunden kan gi dem egne navn senere.
CREATE TABLE memberships (
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role             text NOT NULL CHECK (role IN (
                         'administrator', 'driftsleder', 'feltarbeider', 'forvalter',
                         'brannvernleder', 'leverandor', 'leser', 'kunde')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE sessions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    bytea NOT NULL UNIQUE,     -- SHA-256 av tokenet. Selve tokenet lagres aldri.
    client        text NOT NULL CHECK (client IN ('web', 'mobil')),
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_seen_at  timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- Moduler som er slått på. Kjernen er alltid på og står ikke her.
CREATE TABLE organization_modules (
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    module           text NOT NULL,
    enabled          boolean NOT NULL,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, module)
);

-- Endringslogg på all skriving: hvem, når, før og etter.
CREATE TABLE audit_log (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
    action           text NOT NULL,
    entity           text NOT NULL,
    entity_id        text NOT NULL,
    before           jsonb,
    after            jsonb,
    at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_org_at_idx ON audit_log (organization_id, at DESC);

-- Bakgrunnsjobber i PostgreSQL (varsler, rapporter, e-post, opprydding). Ingen Redis.
CREATE TABLE jobs (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id  uuid REFERENCES organizations(id) ON DELETE CASCADE,
    kind             text NOT NULL,
    payload          jsonb NOT NULL DEFAULT '{}',
    run_at           timestamptz NOT NULL DEFAULT now(),
    attempts         int NOT NULL DEFAULT 0,
    max_attempts     int NOT NULL DEFAULT 5,
    locked_at        timestamptz,
    done_at          timestamptz,
    last_error       text,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready_idx ON jobs (run_at) WHERE done_at IS NULL;

-- Rettigheter for tabeller laget over (default privileges gjelder bare nye).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO spjelkdrift_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO spjelkdrift_app;

-- Radnivåsikkerhet
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_visible ON organizations
    USING (id = app_org_id()
           OR id IN (SELECT organization_id FROM memberships WHERE user_id = app_user_id()));

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_visible ON memberships
    USING (organization_id = app_org_id() OR user_id = app_user_id())
    WITH CHECK (organization_id = app_org_id());

ALTER TABLE organization_modules ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON organization_modules
    USING (organization_id = app_org_id())
    WITH CHECK (organization_id = app_org_id());

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON audit_log
    USING (organization_id = app_org_id())
    WITH CHECK (organization_id = app_org_id());

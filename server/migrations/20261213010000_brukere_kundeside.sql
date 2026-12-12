-- Brukere og kundeside.
--
-- Invitasjoner: driftsleder inviterer en ansatt eller en kunde og sender lenken selv (SMS, e-post, chat).
-- Den som åpner lenken setter navn og passord, eller logger inn med en konto de har fra før.
-- Bare SHA-256 av lenken lagres.
CREATE TABLE invitations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email            citext NOT NULL,
    name             text,
    role             text NOT NULL CHECK (role IN (
                         'administrator', 'driftsleder', 'feltarbeider', 'forvalter',
                         'brannvernleder', 'leverandor', 'leser', 'kunde')),
    -- For rollen kunde: hvilken kunde personen hører til.
    customer_id      uuid REFERENCES customers(id) ON DELETE CASCADE,
    token_sha256     bytea NOT NULL UNIQUE,
    expires_at       timestamptz NOT NULL,
    accepted_at      timestamptz,
    revoked_at       timestamptz,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((role = 'kunde') = (customer_id IS NOT NULL))
);
CREATE INDEX invitations_org_idx ON invitations (organization_id) WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- En bruker med rollen kunde ser bare sin egen kunde.
ALTER TABLE memberships ADD COLUMN customer_id uuid REFERENCES customers(id) ON DELETE SET NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON invitations TO spjelkdrift_app;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON invitations
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Offentlig oppslag: hvilken organisasjon hører en gyldig invitasjon til?
CREATE FUNCTION invitasjon_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM invitations
         WHERE token_sha256 = token_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
    $$;
REVOKE ALL ON FUNCTION invitasjon_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invitasjon_org(bytea) TO spjelkdrift_app;

-- Forespørsler fra kundesiden (ekstra tur, melding) blir oppgaver med kilde «kunde».
ALTER TABLE tasks DROP CONSTRAINT tasks_source_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_source_check CHECK (source IN ('manuell', 'feilmelding', 'plan', 'kunde'));
ALTER TABLE tasks ADD COLUMN customer_id uuid REFERENCES customers(id) ON DELETE SET NULL;
-- Svar fra bedriften til kunden, vist på kundesiden.
ALTER TABLE tasks ADD COLUMN reply text;

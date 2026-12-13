-- Lenke for nytt passord. Administrator eller driftsleder lager den til et medlem som har glemt
-- passordet, og sender den selv (SMS, chat), som invitasjoner. Bare tokenets SHA-256 lagres.
CREATE TABLE password_resets (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_sha256     bytea NOT NULL UNIQUE,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    used_at          timestamptz
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON password_resets
    USING (organization_id = app_org_id())
    WITH CHECK (organization_id = app_org_id());

-- Hvilken organisasjon en gyldig lenke hører til, før serveren vet det.
CREATE FUNCTION passordlenke_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM password_resets
         WHERE token_sha256 = token_hash AND used_at IS NULL AND expires_at > now()
    $$;
REVOKE ALL ON FUNCTION passordlenke_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passordlenke_org(bytea) TO spjelkdrift_app;

-- En leder i én bedrift skal ikke kunne overta en konto som også har tilgang andre steder.
-- Sann bare når brukeren er med i denne organisasjonen og ingen andre, og ikke er plattform-admin.
CREATE FUNCTION bare_medlem_her(uid uuid, org uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = uid AND organization_id = org)
           AND NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = uid AND organization_id <> org)
           AND NOT EXISTS (SELECT 1 FROM users WHERE id = uid AND platform_admin)
    $$;
REVOKE ALL ON FUNCTION bare_medlem_her(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bare_medlem_her(uuid, uuid) TO spjelkdrift_app;

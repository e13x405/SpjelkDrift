-- Kalenderabonnement: hver bruker kan få en hemmelig lenke til en iCal-strøm med oppgavene sine med
-- frist, så de dukker opp i kalenderen på telefonen (Google, Apple, Outlook). Bare hash av lenken lagres.
CREATE TABLE calendar_feeds (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_sha256     bytea NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now(),
    revoked_at       timestamptz,
    last_opened_at   timestamptz
);
-- Høyst én aktiv lenke per bruker og organisasjon. En ny lenke stopper den gamle.
CREATE UNIQUE INDEX calendar_feeds_active_idx ON calendar_feeds (organization_id, user_id) WHERE revoked_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON calendar_feeds TO spjelkdrift_app;
ALTER TABLE calendar_feeds ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON calendar_feeds
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Slår opp organisasjonen til en aktiv kalenderlenke før serveren vet den. Resten går under RLS.
CREATE FUNCTION kalenderlenke_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM calendar_feeds WHERE token_sha256 = token_hash AND revoked_at IS NULL
    $$;
REVOKE ALL ON FUNCTION kalenderlenke_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kalenderlenke_org(bytea) TO spjelkdrift_app;

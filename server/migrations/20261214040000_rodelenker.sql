-- Delbar brøyterapport per rode: entreprenøren gir kommunen (eller en annen oppdragsgiver) en lenke
-- som viser turene på roden som PDF, uten innlogging. Bare hash av lenken lagres.
CREATE TABLE route_share_links (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    route_id         uuid NOT NULL,
    -- Hvem lenken er til, for eksempel «Trondheim kommune, bydrift».
    recipient        text NOT NULL CHECK (length(trim(recipient)) > 0),
    from_date        date NOT NULL,
    -- Tom: løpende, til og med dagen rapporten åpnes.
    to_date          date,
    token_sha256     bytea NOT NULL UNIQUE,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    revoked_at       timestamptz,
    last_opened_at   timestamptz,
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id) ON DELETE CASCADE,
    CHECK (to_date IS NULL OR to_date >= from_date)
);
CREATE INDEX route_share_links_route_idx ON route_share_links (route_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON route_share_links TO spjelkdrift_app;
ALTER TABLE route_share_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON route_share_links
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Slår opp organisasjonen til en gyldig rodelenke før serveren vet den. Resten går under RLS.
CREATE FUNCTION rodelenke_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM route_share_links
         WHERE token_sha256 = token_hash AND revoked_at IS NULL AND expires_at > now()
    $$;
REVOKE ALL ON FUNCTION rodelenke_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rodelenke_org(bytea) TO spjelkdrift_app;

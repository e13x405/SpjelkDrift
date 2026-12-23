-- Meldingen kunden får når stedet er ferdig, med lenke til turrapporten.
-- Bryteren for hele bedriften er av til noen slår den på. customers.notify_visits gjelder i tillegg, per kunde.
ALTER TABLE organizations ADD COLUMN visit_messages boolean NOT NULL DEFAULT false;

-- Én rad per melding som er sendt. Lenken i meldingen gir bare tilgang til disse stedene på denne turen,
-- og bare hash av den lagres.
CREATE TABLE visit_messages (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    trip_id          uuid NOT NULL,
    customer_id      uuid NOT NULL,
    site_ids         uuid[] NOT NULL,
    token_sha256     bytea NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    last_opened_at   timestamptz,
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, customer_id) REFERENCES customers (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX visit_messages_trip_idx ON visit_messages (trip_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON visit_messages TO spjelkdrift_app;
ALTER TABLE visit_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON visit_messages
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- message_queued_at: når markeringen sist ble endret og kunden skal få vite det. Tom: ingenting å si.
-- message_id: meldingen som sa at stedet var ferdig. Angres markeringen etterpå, får kunden en rettelse.
ALTER TABLE site_visits
    ADD COLUMN message_queued_at timestamptz,
    ADD COLUMN message_id uuid REFERENCES visit_messages (id) ON DELETE SET NULL;

-- Slår opp organisasjonen til en gyldig lenke før serveren vet den. Resten går under RLS.
CREATE FUNCTION kundemelding_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM visit_messages WHERE token_sha256 = token_hash AND expires_at > now()
    $$;
REVOKE ALL ON FUNCTION kundemelding_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kundemelding_org(bytea) TO spjelkdrift_app;

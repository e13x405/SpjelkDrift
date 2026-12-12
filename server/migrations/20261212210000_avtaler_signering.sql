-- Avtaler fra bedriften selv: egen logo og firmaopplysninger i brevhodet, egne vilkår (med
-- gjenbrukbare maler) og enkel digital signering av begge parter.
--
-- Signeringen er en enkel elektronisk signatur: hvem (navn, innlogget bruker eller lenke),
-- når, fra hvilken IP-adresse, og kontrollsummen (SHA-256) av dokumentet som ble signert.

-- Firmaopplysninger som står i brevhodet på avtaler.
ALTER TABLE organizations
    ADD COLUMN org_number  text,
    ADD COLUMN address     text,
    ADD COLUMN phone       text,
    ADD COLUMN email       text;

-- Egne vilkår på prisavtalen (fritekst, avsnitt skilles med tom linje).
ALTER TABLE agreements ADD COLUMN terms text;

-- Logoen lagres som en fil på organisasjonen. Et signert dokument peker på originalen.
ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check CHECK (entity IN ('agreement', 'organization'));
ALTER TABLE files DROP CONSTRAINT files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check CHECK (kind IN ('opplastet', 'generert', 'signert', 'logo'));
ALTER TABLE files ADD COLUMN source_file_id uuid REFERENCES files(id) ON DELETE SET NULL;

-- Gjenbrukbare vilkår, f.eks. «Standard vinter» med tidspunkter, snødybde, ansvar og oppsigelse.
CREATE TABLE agreement_term_templates (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    body             text NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, name)
);

-- Signaturer på et avtaledokument. Én per part.
CREATE TABLE agreement_signatures (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    file_id          uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    party            text NOT NULL CHECK (party IN ('leverandor', 'kunde')),
    signer_name      text NOT NULL CHECK (length(trim(signer_name)) > 0),
    user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
    signed_at        timestamptz NOT NULL DEFAULT now(),
    ip               text,
    user_agent       text,
    document_sha256  bytea NOT NULL,
    UNIQUE (file_id, party)
);

-- Lenke kunden får for å lese og signere uten å ha konto. Bare kontrollsummen av lenken lagres.
CREATE TABLE signing_links (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    file_id          uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    token_sha256     bytea NOT NULL UNIQUE,
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    revoked_at       timestamptz
);
CREATE INDEX signing_links_file_idx ON signing_links (file_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON agreement_term_templates, agreement_signatures, signing_links
    TO spjelkdrift_app;

ALTER TABLE agreement_term_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON agreement_term_templates
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE agreement_signatures ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON agreement_signatures
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE signing_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON signing_links
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Slår opp hvilken organisasjon en gyldig signeringslenke hører til, før serveren vet det.
-- Resten av kallet går under RLS med den organisasjonen.
CREATE FUNCTION signeringslenke_org(token_hash bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT organization_id FROM signing_links
         WHERE token_sha256 = token_hash AND revoked_at IS NULL AND expires_at > now()
    $$;
REVOKE ALL ON FUNCTION signeringslenke_org(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION signeringslenke_org(bytea) TO spjelkdrift_app;

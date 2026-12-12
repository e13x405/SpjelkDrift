-- Feilmelding: beboere og leietakere skanner en QR-kode på stedet og melder fra uten innlogging.
-- Meldingen blir en oppgave (source = 'feilmelding'). Den som meldte får en kvitteringslenke
-- der de kan se status, så vi slipper e-post foreløpig.

-- Lenken som står i QR-koden. Ikke hemmelig i seg selv (den henger i oppgangen), men tilfeldig nok
-- til at ingen kan gjette seg fram til andre steder. Kan byttes eller slås av.
ALTER TABLE sites ADD COLUMN report_token text UNIQUE;

ALTER TABLE tasks ADD COLUMN reporter_name text;
ALTER TABLE tasks ADD COLUMN reporter_contact text;
-- SHA-256 av kvitteringen. Selve kvitteringen lagres bare hos den som meldte.
ALTER TABLE tasks ADD COLUMN receipt_sha256 bytea UNIQUE;

-- Offentlig oppslag uten organisasjon: hvilken organisasjon og hvilket sted hører lenken til?
-- Bare når feilmelding-modulen er på.
CREATE FUNCTION feilmelding_sted(token text)
    RETURNS TABLE (organization_id uuid, site_id uuid, org_name text, site_name text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT s.organization_id, s.id, o.name, s.name
          FROM sites s
          JOIN organizations o ON o.id = s.organization_id
          JOIN organization_modules m ON m.organization_id = s.organization_id
                                     AND m.module = 'feilmelding' AND m.enabled
         WHERE s.report_token = token AND s.archived_at IS NULL
    $$;
REVOKE ALL ON FUNCTION feilmelding_sted(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION feilmelding_sted(text) TO spjelkdrift_app;

-- Offentlig oppslag av status med kvitteringen.
CREATE FUNCTION feilmelding_kvittering(receipt bytea) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$ SELECT organization_id FROM tasks WHERE receipt_sha256 = receipt $$;
REVOKE ALL ON FUNCTION feilmelding_kvittering(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION feilmelding_kvittering(bytea) TO spjelkdrift_app;

-- Varsel til kunden når stedet er brøytet: kunden (eller bedriften) slår det på per kunde. Varselet går
-- når føreren markerer stedet ferdig eller avslutter turen, som push til kundens brukere og e-post til
-- kundens brukere og kundens e-postadresse. notified_at hindrer at samme besøk varsles to ganger.
ALTER TABLE customers ADD COLUMN notify_visits boolean NOT NULL DEFAULT false;
ALTER TABLE site_visits ADD COLUMN notified_at timestamptz;

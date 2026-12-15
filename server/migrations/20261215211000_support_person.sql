-- Kunden velger hvilken person i supporten som får tilgang. NULL = alle i supporten (eldre tilganger).
ALTER TABLE support_grants ADD COLUMN support_user_id uuid REFERENCES users(id) ON DELETE CASCADE;

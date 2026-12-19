-- Lesbar ID per objekt («BS201» = brannslange, 2. etasje, nr. 1). Foreslås automatisk og kan rettes for hånd.
-- Står stort på QR-etiketten, så den kan leses opp eller skrives inn.
ALTER TABLE objects ADD COLUMN asset_code text CHECK (asset_code IS NULL OR length(trim(asset_code)) BETWEEN 1 AND 16);
CREATE UNIQUE INDEX objects_asset_code_idx ON objects (site_id, upper(asset_code)) WHERE asset_code IS NOT NULL;

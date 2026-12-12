-- Sommerdrift: pris per utført jobb (gressklipp, feiing, ugressfjerning). En jobb er en utført oppgave
-- i modulen sesongdrift på et av kundens steder, typisk laget fra en ukentlig plan i årshjulet.
ALTER TABLE agreement_lines DROP CONSTRAINT agreement_lines_kind_check;
ALTER TABLE agreement_lines ADD CONSTRAINT agreement_lines_kind_check
    CHECK (kind IN ('fastpris', 'per_tur', 'per_time', 'per_jobb'));

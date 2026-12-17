-- Tegninger per etasje, og angre på endringer i bygget.
--
-- Tegningen er et bilde (PDF gjøres om til bilde i nettleseren før opplasting). Enhetene står i meter, og
-- etasjen husker hvordan tegningens piksler ligger i meterne: x_m = origo_x + skala · (cos r · px − sin r · py),
-- y_m = origo_y + skala · (sin r · px + cos r · py). En ny tegning plasseres med to ankerpunkter, så
-- enhetene blir stående riktig uten å plasseres på nytt.

ALTER TABLE files DROP CONSTRAINT files_entity_check;
ALTER TABLE files ADD CONSTRAINT files_entity_check
    CHECK (entity IN ('agreement', 'organization', 'task', 'deviation', 'site', 'incident', 'floor'));
ALTER TABLE files DROP CONSTRAINT files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check
    CHECK (kind IN ('opplastet', 'generert', 'signert', 'logo', 'bilde', 'dokument', 'tegning'));

ALTER TABLE site_floors
    ADD COLUMN drawing_file_id uuid REFERENCES files(id) ON DELETE SET NULL,
    ADD COLUMN drawing_width_px int CHECK (drawing_width_px > 0),
    ADD COLUMN drawing_height_px int CHECK (drawing_height_px > 0),
    ADD COLUMN drawing_m_per_px double precision CHECK (drawing_m_per_px > 0),
    ADD COLUMN drawing_rotation double precision,
    ADD COLUMN drawing_origin_x_m double precision,
    ADD COLUMN drawing_origin_y_m double precision;

-- Hvor enheten stod før en flytting, så den kan angres. Og når en hendelse ble angret.
ALTER TABLE object_events
    ADD COLUMN prev_floor_id uuid REFERENCES site_floors(id) ON DELETE SET NULL,
    ADD COLUMN prev_pos_x_m double precision,
    ADD COLUMN prev_pos_y_m double precision,
    ADD COLUMN undone_at timestamptz;

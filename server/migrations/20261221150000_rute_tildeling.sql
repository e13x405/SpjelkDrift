-- Fast tildeling av en rute: hvem som vanligvis kjører den og med hvilken maskin.
-- Er bare et utgangspunkt: sjåføren kan fortsatt velge en annen rute, og ledere kan bytte når som helst.
ALTER TABLE routes
    ADD COLUMN default_user_id       uuid REFERENCES users (id) ON DELETE SET NULL,
    ADD COLUMN default_equipment_id  uuid REFERENCES equipment (id) ON DELETE SET NULL;

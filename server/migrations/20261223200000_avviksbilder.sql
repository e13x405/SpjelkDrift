-- Bildet fra turen dokumenterer et avvik: hva det er, og punktet sjåføren satte i kartet.
-- Bilder fra eldre utgaver av appen har ingen av delene.
ALTER TABLE trip_photos
    ADD COLUMN kind text CHECK (kind IN ('skade', 'bil_i_veien', 'hinder', 'annet')),
    ADD COLUMN lat  double precision CHECK (lat BETWEEN -90 AND 90),
    ADD COLUMN lon  double precision CHECK (lon BETWEEN -180 AND 180),
    ADD CONSTRAINT trip_photos_punkt_check CHECK ((lat IS NULL) = (lon IS NULL));

-- Lederen merker avviket på bildet som ordnet, så det forsvinner fra «Bør ordnes» på Hjem.
ALTER TABLE trip_photos
    ADD COLUMN handled_at timestamptz,
    ADD COLUMN handled_by uuid REFERENCES users (id) ON DELETE SET NULL;

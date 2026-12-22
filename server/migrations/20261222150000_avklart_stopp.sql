-- Når lederen har svart på «Bør sjekkes» for et sted på en tur. Da spør vi ikke igjen.
ALTER TABLE site_visits
    ADD COLUMN resolved_at timestamptz,
    ADD COLUMN resolved_by uuid REFERENCES users (id) ON DELETE SET NULL;

-- Oppgaver gir timer: tiden fra «Start» til «Ferdig» lagres som en timeføring som driftsleder godkjenner.
ALTER TABLE time_entries ADD COLUMN task_id uuid REFERENCES tasks(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX time_entries_task_idx ON time_entries (task_id) WHERE task_id IS NOT NULL;

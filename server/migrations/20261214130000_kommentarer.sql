-- Kommentarer på oppgaver: korte beskjeder mellom driftsleder og den som gjør jobben
-- («nøkkelen ligger i postkassen»). Kunden ser dem ikke; kundens svar går via oppgavens svarfelt.
CREATE TABLE task_comments (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    task_id          uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
    body             text NOT NULL CHECK (length(trim(body)) > 0 AND length(body) <= 2000),
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_comments_task_idx ON task_comments (task_id, created_at);

GRANT SELECT, INSERT ON task_comments TO spjelkdrift_app;
ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON task_comments
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

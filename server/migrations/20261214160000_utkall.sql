-- Utkall: driftsleder kaller ut sjåfører («ut og brøyt nå») med push, og hver svarer ja eller nei.
-- id lages av klienten, så et utkall sendt to ganger ikke gir dobbel push.
CREATE TABLE callouts (
    id               uuid PRIMARY KEY,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    message          text NOT NULL CHECK (length(trim(message)) > 0 AND length(message) <= 500),
    route_id         uuid,
    site_ids         uuid[] NOT NULL DEFAULT '{}',
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id)
);
CREATE INDEX callouts_org_created_idx ON callouts (organization_id, created_at DESC);

CREATE TABLE callout_answers (
    callout_id       uuid NOT NULL REFERENCES callouts(id) ON DELETE CASCADE,
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    answer           text NOT NULL DEFAULT 'venter' CHECK (answer IN ('venter', 'ja', 'nei')),
    answered_at      timestamptz,
    PRIMARY KEY (callout_id, user_id)
);
CREATE INDEX callout_answers_user_idx ON callout_answers (user_id, answer);

GRANT SELECT, INSERT, UPDATE ON callouts, callout_answers TO spjelkdrift_app;
ALTER TABLE callouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON callouts
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE callout_answers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON callout_answers
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

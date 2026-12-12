-- Push-varsler til mobilappen via Expo. Ett token per telefon. Hører til brukeren, ikke organisasjonen
-- (som økter), så tabellen har ingen organization_id. Bare serveren og arbeideren leser den.
CREATE TABLE push_tokens (
    token       text PRIMARY KEY CHECK (length(token) BETWEEN 10 AND 200),
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform    text NOT NULL CHECK (platform IN ('ios', 'android')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON push_tokens TO spjelkdrift_app;

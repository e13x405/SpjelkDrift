-- Passnøkler: logg inn med Face ID, Touch ID, Windows Hello eller sikkerhetsnøkkel. Nøkkelen hører til personen, ikke
-- en bedrift, og er derfor uten organization_id. Her ligger bare den offentlige delen; den hemmelige forlater aldri enheten.
CREATE TABLE passkeys (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id  bytea NOT NULL UNIQUE,
    -- Den offentlige nøkkelen og telleren, slik webauthn-rs lagrer dem.
    data           jsonb NOT NULL,
    -- Hvor den ble laget, f.eks. «iPhone», så man kjenner den igjen i listen.
    name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    created_at     timestamptz NOT NULL DEFAULT now(),
    last_used_at   timestamptz
);
CREATE INDEX passkeys_user_idx ON passkeys (user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON passkeys TO spjelkdrift_app;
ALTER TABLE passkeys ENABLE ROW LEVEL SECURITY;
-- Bare en selv, uansett bedrift og rolle.
CREATE POLICY egen ON passkeys USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- Som i 20261222233000_profilbilder.sql, men passnøklene slettes også.
CREATE OR REPLACE FUNCTION slett_egen_konto() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
    DECLARE
        uid uuid := app_user_id();
    BEGIN
        IF uid IS NULL THEN
            RAISE EXCEPTION 'ingen bruker';
        END IF;
        IF EXISTS (SELECT 1 FROM users WHERE id = uid AND platform_admin) THEN
            RETURN 'plattform';
        END IF;
        IF EXISTS (
            SELECT 1 FROM memberships m
             WHERE m.user_id = uid AND m.role = 'administrator'
               AND NOT EXISTS (SELECT 1 FROM memberships a JOIN users u ON u.id = a.user_id
                                WHERE a.organization_id = m.organization_id AND a.role = 'administrator'
                                  AND a.user_id <> uid AND u.disabled_at IS NULL)
        ) THEN
            RETURN 'eneste_admin';
        END IF;
        INSERT INTO audit_log (organization_id, user_id, action, entity, entity_id, before, after)
        SELECT m.organization_id, uid, 'user.delete_self', 'user', uid::text,
               jsonb_build_object('role', m.role), NULL
          FROM memberships m WHERE m.user_id = uid;
        DELETE FROM memberships WHERE user_id = uid;
        DELETE FROM sessions WHERE user_id = uid;
        DELETE FROM push_tokens WHERE user_id = uid;
        DELETE FROM password_resets WHERE user_id = uid;
        DELETE FROM notifications WHERE user_id = uid;
        DELETE FROM user_photos WHERE user_id = uid;
        DELETE FROM passkeys WHERE user_id = uid;
        UPDATE calendar_feeds SET revoked_at = now() WHERE user_id = uid AND revoked_at IS NULL;
        UPDATE users
           SET name = 'Slettet bruker', email = 'slettet-' || id || '@slettet.invalid',
               password_hash = NULL, totp_secret = NULL, disabled_at = now()
         WHERE id = uid;
        RETURN 'ok';
    END
    $$;

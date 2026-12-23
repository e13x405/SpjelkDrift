-- Profilbilder. Bildet følger personen, som navnet, og er derfor uten organization_id. Serveren lager alltid en
-- liten kvadratisk JPEG uten metadata, så en rad er på 10–30 kB.
CREATE TABLE user_photos (
    user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    -- Ny for hvert bilde, så klientene kan huske bildet til det byttes.
    version     uuid NOT NULL DEFAULT gen_random_uuid(),
    data        bytea NOT NULL CHECK (octet_length(data) <= 200 * 1024),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE user_photos ALTER COLUMN data SET STORAGE EXTERNAL;

GRANT SELECT, INSERT, UPDATE, DELETE ON user_photos TO spjelkdrift_app;
ALTER TABLE user_photos ENABLE ROW LEVEL SECURITY;
-- Synlig for en selv og for bedriftene personen er med i nå.
CREATE POLICY les ON user_photos FOR SELECT
    USING (user_id = app_user_id()
           OR user_id IN (SELECT user_id FROM memberships WHERE organization_id = app_org_id()));
-- En leder kan bare endre bildet til den som ikke er med i andre bedrifter, som for passordlenker.
CREATE POLICY skriv ON user_photos FOR ALL
    USING (user_id = app_user_id() OR bare_medlem_her(user_id, app_org_id()))
    WITH CHECK (user_id = app_user_id() OR bare_medlem_her(user_id, app_org_id()));

-- Som i 20261214120000_slett_konto.sql, men profilbildet slettes også. Raden i users blir stående, så
-- ON DELETE CASCADE slår ikke inn.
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
        UPDATE calendar_feeds SET revoked_at = now() WHERE user_id = uid AND revoked_at IS NULL;
        UPDATE users
           SET name = 'Slettet bruker', email = 'slettet-' || id || '@slettet.invalid',
               password_hash = NULL, totp_secret = NULL, disabled_at = now()
         WHERE id = uid;
        RETURN 'ok';
    END
    $$;

-- Brukeren sletter sin egen konto (krav i App Store). Personopplysningene fjernes, men raden blir
-- stående som «Slettet bruker», så timer, turer og endringslogg hos bedriftene fortsatt henger sammen.
-- Den som er eneste administrator i en bedrift, må gi rollen til en annen først.
CREATE FUNCTION slett_egen_konto() RETURNS text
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
        UPDATE calendar_feeds SET revoked_at = now() WHERE user_id = uid AND revoked_at IS NULL;
        UPDATE users
           SET name = 'Slettet bruker', email = 'slettet-' || id || '@slettet.invalid',
               password_hash = NULL, totp_secret = NULL, disabled_at = now()
         WHERE id = uid;
        RETURN 'ok';
    END
    $$;
REVOKE ALL ON FUNCTION slett_egen_konto() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION slett_egen_konto() TO spjelkdrift_app;

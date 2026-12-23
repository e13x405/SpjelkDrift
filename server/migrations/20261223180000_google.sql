-- Innlogging med Google. Koblingen lages av personen selv, innlogget, og aldri ut fra e-postadressen.
CREATE TABLE external_logins (
    provider      text NOT NULL CHECK (provider IN ('google')),
    -- Den faste id-en personen har hos leverandøren («sub»). E-posten der kan byttes og brukes bare til visning.
    subject       text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
    user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email         text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz,
    PRIMARY KEY (provider, subject),
    UNIQUE (user_id, provider)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON external_logins TO spjelkdrift_app;
ALTER TABLE external_logins ENABLE ROW LEVEL SECURITY;
-- Bare en selv, uansett bedrift og rolle.
CREATE POLICY egen ON external_logins USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- Hvem en Google-konto er koblet til. Ved innlogging vet vi det ikke ennå, så RLS kan ikke brukes til oppslaget.
CREATE FUNCTION ekstern_bruker(p_provider text, p_subject text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$ SELECT user_id FROM external_logins WHERE provider = p_provider AND subject = p_subject $$;
REVOKE ALL ON FUNCTION ekstern_bruker(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ekstern_bruker(text, text) TO spjelkdrift_app;

-- Som i 20261223170000_passnokler.sql, men koblingen til Google slettes også.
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
        DELETE FROM external_logins WHERE user_id = uid;
        UPDATE calendar_feeds SET revoked_at = now() WHERE user_id = uid AND revoked_at IS NULL;
        UPDATE users
           SET name = 'Slettet bruker', email = 'slettet-' || id || '@slettet.invalid',
               password_hash = NULL, totp_secret = NULL, disabled_at = now()
         WHERE id = uid;
        RETURN 'ok';
    END
    $$;

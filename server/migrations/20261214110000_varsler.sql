-- Varsler i appen. Hvert push-varsel lagres også her, så brukeren ser det i appen selv om push ikke
-- kom fram (Expo Go, avslått varsling, ny telefon). Fylles av en trigger på jobbkøen, så alt som
-- sender push (også SQL-funksjonene for påminnelser) kommer med uten egen kode.
CREATE TABLE notifications (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title            text NOT NULL,
    body             text NOT NULL DEFAULT '',
    -- Skjermen i appen som åpnes, for eksempel /oppgave/<id>.
    path             text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    read_at          timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

GRANT SELECT, UPDATE ON notifications TO spjelkdrift_app;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON notifications
    USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

CREATE FUNCTION lagre_varsel() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
    BEGIN
        INSERT INTO notifications (organization_id, user_id, title, body, path)
        SELECT NEW.organization_id, u.id, coalesce(NEW.payload->>'title', ''), coalesce(NEW.payload->>'body', ''),
               NEW.payload->>'path'
          FROM jsonb_array_elements_text(coalesce(NEW.payload->'user_ids', '[]'::jsonb)) AS e(v)
          JOIN users u ON u.id = e.v::uuid
          -- Bare medlemmer av organisasjonen.
          JOIN memberships m ON m.user_id = u.id AND m.organization_id = NEW.organization_id;
        RETURN NEW;
    END
    $$;
CREATE TRIGGER jobs_lagre_varsel AFTER INSERT ON jobs
    FOR EACH ROW WHEN (NEW.kind = 'push' AND NEW.organization_id IS NOT NULL)
    EXECUTE FUNCTION lagre_varsel();

-- Rydder varsler eldre enn `dager`. Kjøres av jobbkøen, som går under RLS.
CREATE FUNCTION rydd_varsler(dager int) RETURNS bigint
    LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        WITH d AS (DELETE FROM notifications WHERE created_at < now() - make_interval(days => dager) RETURNING 1)
        SELECT count(*) FROM d
    $$;
REVOKE ALL ON FUNCTION rydd_varsler(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rydd_varsler(int) TO spjelkdrift_app;

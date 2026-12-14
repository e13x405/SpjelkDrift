-- «Glemt passord?» på innloggingen: personen ber selv om lenke på e-post. Da er det e-posten som
-- beviser eierskapet, så sperren for kontoer med flere bedrifter (bare_medlem_her) gjelder ikke.
ALTER TABLE password_resets ADD COLUMN self_service boolean NOT NULL DEFAULT false;

-- Organisasjonen lenken lagres under: den første personen ble med i. Før serveren vet noe om
-- personen er det ingen organisasjon satt, derfor SECURITY DEFINER.
CREATE FUNCTION glemt_passord_org(uid uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
        SELECT m.organization_id FROM memberships m
          JOIN users u ON u.id = m.user_id
         WHERE m.user_id = uid AND u.disabled_at IS NULL AND NOT u.platform_admin
         ORDER BY m.created_at LIMIT 1
    $$;
REVOKE ALL ON FUNCTION glemt_passord_org(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION glemt_passord_org(uuid) TO spjelkdrift_app;

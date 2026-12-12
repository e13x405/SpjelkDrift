-- Kunder, steder, ruter, prisavtaler, turer med GPS, besøk på steder og timer.
--
-- Personvern: GPS lagres bare mens en tur pågår (sjåføren starter og stopper selv).
-- Rå punkter (trip_points) slettes etter 90 dager av jobben «slett_gammel_gps».
-- Besøk og timer er sammendrag som brukes som fakturagrunnlag og beholdes lenger.

-- Kunder (sluttkunden som får brøytet, klipt osv.).
CREATE TABLE customers (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    kind             text NOT NULL DEFAULT 'bedrift' CHECK (kind IN ('privat', 'bedrift', 'offentlig')),
    email            text,
    phone            text,
    address          text,
    note             text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    archived_at      timestamptz,
    UNIQUE (organization_id, id)
);
CREATE INDEX customers_org_idx ON customers (organization_id) WHERE archived_at IS NULL;

-- Steder: en vei, en parkeringsplass, et næringsbygg eller en privat innkjørsel.
-- position er punktet på kartet. shape (valgfri) er veien eller området, og brukes til å se
-- når bilen er på stedet. radius_m er hvor nær bilen må være.
CREATE TABLE sites (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id      uuid,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    kind             text NOT NULL DEFAULT 'annet'
                         CHECK (kind IN ('vei', 'parkering', 'naering', 'privat', 'annet')),
    address          text,
    position         geometry(Point, 4326) NOT NULL,
    shape            geometry(Geometry, 4326),
    radius_m         int NOT NULL DEFAULT 30 CHECK (radius_m BETWEEN 5 AND 500),
    note             text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    archived_at      timestamptz,
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, customer_id) REFERENCES customers (organization_id, id)
);
CREATE INDEX sites_org_idx ON sites (organization_id) WHERE archived_at IS NULL;
CREATE INDEX sites_position_idx ON sites USING gist (position);

-- Ruter: steder i kjørerekkefølge.
CREATE TABLE routes (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    created_at       timestamptz NOT NULL DEFAULT now(),
    archived_at      timestamptz,
    UNIQUE (organization_id, id)
);

CREATE TABLE route_sites (
    organization_id  uuid NOT NULL,
    route_id         uuid NOT NULL,
    site_id          uuid NOT NULL,
    position         int NOT NULL,
    PRIMARY KEY (route_id, site_id),
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id) ON DELETE CASCADE
);

-- Prisavtaler med sluttkunden. En avtale har én eller flere linjer:
--   fastpris:  amount_ore for perioden
--   per_tur:   amount_ore per tur, eventuelt først etter after_visits turer i perioden
--   per_time:  amount_ore per time
-- site_id på en linje begrenser den til ett sted; tom betyr alle kundens steder.
CREATE TABLE agreements (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id      uuid NOT NULL,
    name             text NOT NULL CHECK (length(trim(name)) > 0),
    valid_from       date,
    valid_to         date,
    created_at       timestamptz NOT NULL DEFAULT now(),
    archived_at      timestamptz,
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, customer_id) REFERENCES customers (organization_id, id),
    CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

CREATE TABLE agreement_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL,
    agreement_id     uuid NOT NULL,
    position         int NOT NULL,
    kind             text NOT NULL CHECK (kind IN ('fastpris', 'per_tur', 'per_time')),
    amount_ore       bigint NOT NULL CHECK (amount_ore >= 0),
    site_id          uuid,
    after_visits     int CHECK (after_visits IS NULL OR after_visits >= 0),
    note             text,
    FOREIGN KEY (organization_id, agreement_id) REFERENCES agreements (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id)
);
CREATE INDEX agreement_lines_agreement_idx ON agreement_lines (agreement_id);

-- Turer. id lages av appen, slik at en tur kan startes uten dekning.
CREATE TABLE trips (
    id                uuid PRIMARY KEY,
    organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id           uuid NOT NULL REFERENCES users(id),
    route_id          uuid,
    started_at        timestamptz NOT NULL,
    ended_at          timestamptz,
    -- Siste kjente posisjon, for driftslederens live-kart. Tømmes sammen med rå GPS.
    last_position     geometry(Point, 4326),
    last_position_at  timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, route_id) REFERENCES routes (organization_id, id),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX trips_active_idx ON trips (organization_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX trips_org_started_idx ON trips (organization_id, started_at DESC);

-- Rå GPS. Én rad per punkt, nøkkel (tur, tidspunkt) så appen trygt kan sende på nytt.
CREATE TABLE trip_points (
    organization_id  uuid NOT NULL,
    trip_id          uuid NOT NULL,
    recorded_at      timestamptz NOT NULL,
    position         geometry(Point, 4326) NOT NULL,
    accuracy_m       real,
    speed_mps        real,
    heading          real,
    PRIMARY KEY (trip_id, recorded_at),
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX trip_points_recorded_idx ON trip_points (recorded_at);

-- Besøk på et sted under en tur. Settes av GPS (arrived_at/left_at) og av sjåføren (status).
CREATE TABLE site_visits (
    organization_id  uuid NOT NULL,
    trip_id          uuid NOT NULL,
    site_id          uuid NOT NULL,
    arrived_at       timestamptz,
    left_at          timestamptz,
    status           text CHECK (status IN ('ferdig', 'hoppet_over')),
    status_at        timestamptz,
    PRIMARY KEY (trip_id, site_id),
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id)
);
CREATE INDEX site_visits_site_idx ON site_visits (site_id);

-- Timer (modulen «timer»). Fra brøyting lages de fra timeforslaget etter turen.
CREATE TABLE time_entries (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users(id),
    trip_id          uuid,
    site_id          uuid,
    started_at       timestamptz NOT NULL,
    ended_at         timestamptz NOT NULL,
    note             text,
    status           text NOT NULL DEFAULT 'lagret' CHECK (status IN ('lagret', 'godkjent')),
    approved_by      uuid REFERENCES users(id),
    approved_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, trip_id) REFERENCES trips (organization_id, id),
    FOREIGN KEY (organization_id, site_id) REFERENCES sites (organization_id, id),
    CHECK (ended_at > started_at)
);
CREATE INDEX time_entries_org_start_idx ON time_entries (organization_id, started_at);
CREATE INDEX time_entries_user_idx ON time_entries (user_id, started_at);

-- Rettigheter (default privileges fra kjernen dekker nye tabeller, men vi er tydelige).
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, sites, routes, route_sites, agreements,
    agreement_lines, trips, trip_points, site_visits, time_entries TO spjelkdrift_app;

-- Radnivåsikkerhet
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON customers USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sites USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON routes USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE route_sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON route_sites USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE agreements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON agreements USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE agreement_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON agreement_lines USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON trips USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE trip_points ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON trip_points USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE site_visits ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON site_visits USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON time_entries USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());

-- Sletting av gammel GPS på tvers av organisasjoner. Jobbkøen kjører som spjelkdrift_app,
-- som er underlagt RLS, så funksjonen kjører som eieren og gjør bare akkurat dette.
CREATE FUNCTION slett_gammel_gps(dager int) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
DECLARE
    antall bigint;
BEGIN
    IF dager < 1 THEN
        RAISE EXCEPTION 'dager må være minst 1';
    END IF;
    DELETE FROM trip_points WHERE recorded_at < now() - make_interval(days => dager);
    GET DIAGNOSTICS antall = ROW_COUNT;
    UPDATE trips SET last_position = NULL, last_position_at = NULL
     WHERE last_position IS NOT NULL AND last_position_at < now() - make_interval(days => dager);
    RETURN antall;
END
$$;
REVOKE ALL ON FUNCTION slett_gammel_gps(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION slett_gammel_gps(int) TO spjelkdrift_app;

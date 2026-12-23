-- Turen ble avsluttet av serveren fordi sjåføren startet en ny, f.eks. på en annen telefon. Sluttiden er da bare det vi
-- visste den gangen. Kommer resten fra den første telefonen senere, flyttes den.
ALTER TABLE trips ADD COLUMN ended_auto boolean NOT NULL DEFAULT false;

-- Hvem man kan ringe når noe skjer: nummeret til kollegene, og kontaktpersonen hos kunden og på stedet.
-- Nummeret til en ansatt ligger på medlemskapet, ikke på kontoen. Da ser bare den bedriften det, og det
-- forsvinner når personen slutter eller sletter kontoen sin.
ALTER TABLE memberships ADD COLUMN phone text CHECK (length(phone) BETWEEN 1 AND 30);

-- Nummeret og e-posten til kontaktpersonen er de som allerede står på kunden.
ALTER TABLE customers ADD COLUMN contact_name text CHECK (length(contact_name) BETWEEN 1 AND 120);

-- Et sted kan ha sin egen kontaktperson, f.eks. en vaktmester. Den brukes i stedet for kundens.
ALTER TABLE sites
    ADD COLUMN contact_name  text CHECK (length(contact_name) BETWEEN 1 AND 120),
    ADD COLUMN contact_phone text CHECK (length(contact_phone) BETWEEN 1 AND 30),
    ADD CONSTRAINT sites_contact_name_needs_phone CHECK (contact_name IS NULL OR contact_phone IS NOT NULL);

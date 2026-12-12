-- Kundenummeret i kundens regnskapssystem (Duett, Tripletex osv.), så fakturagrunnlaget kan leses inn
-- uten at regnskapsføreren må finne kunden på navn. Valgfritt og unikt per organisasjon.
ALTER TABLE customers ADD COLUMN customer_number text;
CREATE UNIQUE INDEX customers_number_idx ON customers (organization_id, customer_number)
    WHERE customer_number IS NOT NULL;

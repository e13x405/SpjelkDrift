-- Hvorfor sjåføren hoppet over stedet. Frivillig, og bare satt når status er 'hoppet_over'.
ALTER TABLE site_visits ADD COLUMN skip_reason text
    CHECK (skip_reason IN ('bil_i_veien', 'last_port', 'allerede_ryddet', 'ikke_behov'));

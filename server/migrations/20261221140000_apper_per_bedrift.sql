-- Appene Bygg, Penger og Mannskap kjøpes hver for seg (Brøyting er modulen `sesongdrift`).
-- Eksisterende bedrifter beholder menyen de har i dag; nye bedrifter får dem bare når de slås på.
INSERT INTO organization_modules (organization_id, module, enabled)
SELECT o.id, m.module, true
FROM organizations o
CROSS JOIN (VALUES ('bygg'), ('penger'), ('mannskap')) AS m(module)
ON CONFLICT (organization_id, module) DO NOTHING;

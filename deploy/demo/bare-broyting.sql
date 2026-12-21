-- Demobedriften skal bare ha Brøyting: slår av appene Bygg, Penger og Mannskap. Koden og dataene ligger igjen.
-- Kjøres som databaseeier mot en demo-organisasjon (ikke mot ekte kundedata):
--   psql "$OWNER_DATABASE_URL" -v org="'Navn på organisasjonen'" -f deploy/demo/bare-broyting.sql
INSERT INTO organization_modules (organization_id, module, enabled)
SELECT o.id, m.module, m.enabled
FROM organizations o
CROSS JOIN (VALUES ('sesongdrift', true), ('bygg', false), ('penger', false), ('mannskap', false)) AS m(module, enabled)
WHERE o.name = :org
ON CONFLICT (organization_id, module) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();

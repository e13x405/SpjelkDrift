// Slettede ruter nederst på Ruter-siden, sammenfoldet, så en rute som ble slettet ved en feil er lett å få tilbake.
import { useQuery } from "@tanstack/react-query";
import { alleRuterQuery } from "../../lib/drift";
import { ErrorText, SecondaryButton } from "../../ui";
import { useHentTilbakeRute } from "./slettRute";

export function SlettedeRuter() {
  const alle = useQuery(alleRuterQuery);
  const hent = useHentTilbakeRute();
  const slettet = (alle.data ?? []).filter((r) => r.archived);
  if (slettet.length === 0) return null;
  return (
    <details>
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold text-muted">
        {slettet.length} {slettet.length === 1 ? "slettet rute" : "slettede ruter"}
      </summary>
      <ul className="divide-y divide-line rounded-card bg-surface">
        {slettet.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{r.name}</span>
              <span className="tall block text-sm text-muted">
                {r.site_ids.length} {r.site_ids.length === 1 ? "sted" : "steder"}
              </span>
            </span>
            <SecondaryButton aria-label={`Hent tilbake ${r.name}`} disabled={hent.isPending} onClick={() => hent.mutate(r)}>
              Hent tilbake
            </SecondaryButton>
          </li>
        ))}
      </ul>
      <ErrorText>{hent.error?.message}</ErrorText>
    </details>
  );
}

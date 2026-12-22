// Bildene sjåføren har tatt på turen, med sted og klokkeslett. Lederen kan slette et bilde som ikke skulle vært der.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { bekreft } from "../../lib/bekreft";
import { klokke } from "../../lib/tekst";
import type { Tur } from "../../lib/typer";
import { ErrorText, TextButton } from "../../ui";
import { Bilde } from "../kjerne/Bilder";

export type Turbilde = Tur["photos"][number];

/** Stedet bildet er tatt på, eller «Underveis». */
export const bildeSted = (tur: Tur, b: Turbilde) => tur.stops.find((s) => s.site_id === b.site_id)?.name ?? "Underveis";

export function TurBilder({ tur }: { tur: Tur }) {
  const qc = useQueryClient();
  const slett = useMutation({
    meta: { melding: "Bildet er slettet" },
    mutationFn: async (id: string) => {
      const { error, response } = await api.DELETE("/api/sesongdrift/bilder/{id}", { params: { path: { id } } });
      if (!response.ok) throw new Error(error?.message ?? "Kunne ikke slette bildet");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tur", tur.id] }),
  });
  if (tur.photos.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-muted">Bilder</h3>
      <ul className="flex flex-wrap gap-4">
        {tur.photos.map((b) => (
          <li key={b.id} className="w-32">
            <Bilde id={b.id} className="h-24 w-32" />
            <p className="mt-1 truncate text-sm font-semibold" title={bildeSted(tur, b)}>
              {bildeSted(tur, b)}
            </p>
            <div className="flex items-center justify-between">
              <span className="tall text-sm text-muted">{klokke(b.taken_at)}</span>
              <TextButton
                disabled={slett.isPending}
                onClick={async () => {
                  if (await bekreft({ tekst: "Slette bildet?", detalj: "Det kan ikke hentes tilbake.", ja: "Slett" })) slett.mutate(b.id);
                }}
              >
                Slett
              </TextButton>
            </div>
          </li>
        ))}
      </ul>
      <ErrorText>{slett.error?.message}</ErrorText>
    </section>
  );
}

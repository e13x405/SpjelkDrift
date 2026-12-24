// Sletting er arkivering på serveren: ruta forsvinner fra lister, kart og app, mens turene beholder den. Stedene,
// veiene og sjåføren blir med når den hentes tilbake.
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { alleRuterQuery, lagreRute, ruterQuery } from "../../lib/drift";
import { visMelding } from "../../lib/melding";
import type { Rute } from "../../lib/typer";

/** Lagrer ruta slik den er på serveren nå, ikke slik den sto i hurtiglageret. */
export async function settSlettet(qc: QueryClient, id: string, archived: boolean) {
  const r = (await qc.fetchQuery({ ...alleRuterQuery, staleTime: 0 })).find((x) => x.id === id);
  if (!r) throw new Error("Fant ikke ruta. Last siden på nytt.");
  return lagreRute(id, { name: r.name, site_ids: r.site_ids, steps: r.steps, archived });
}

export function useSlettRute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (r: Rute) => settSlettet(qc, r.id, true),
    onSuccess: (r) => visMelding(`${r.name} er slettet`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ruter"] }),
  });
}

export function useHentTilbakeRute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (r: Rute) => {
      const tilbake = await settSlettet(qc, r.id, false);
      const andre = new Set((await qc.fetchQuery({ ...ruterQuery, staleTime: 0 })).filter((x) => x.id !== r.id).flatMap((x) => x.site_ids));
      return { tilbake, dobbelt: tilbake.site_ids.filter((id) => andre.has(id)).length };
    },
    // Stedene kan ha fått en ny rute i mellomtiden, og da kjøres de to ganger.
    onSuccess: ({ tilbake, dobbelt }) =>
      visMelding(`${tilbake.name} er hentet tilbake${dobbelt ? `. ${dobbelt} ${dobbelt === 1 ? "sted står" : "steder står"} også på en annen rute` : ""}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ruter"] }),
  });
}

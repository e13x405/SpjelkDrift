import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { lagreRute, leggIListe, ruterQuery, stederQuery } from "../../lib/drift";
import { visMelding } from "../../lib/melding";
import { leggEtter, leggInn, taUt } from "../../lib/rute";

/** Ruta slik den er nå. Hele rekkefølgen lagres, så en gammel utgave ville slettet det andre har endret. */
export async function hentRute(qc: QueryClient, id: string) {
  const r = (await qc.fetchQuery({ ...ruterQuery, staleTime: 0 })).find((x) => x.id === id);
  if (!r) throw new Error("Fant ikke ruta. Last siden på nytt.");
  return r;
}

async function leggPa(qc: QueryClient, ruteId: string, stedId: string) {
  const [r, steder] = await Promise.all([hentRute(qc, ruteId), qc.ensureQueryData(stederQuery)]);
  if (r.site_ids.includes(stedId)) return { rute: r, nummer: null };
  const { body, nummer } = leggInn(r, stedId, new Map(steder.map((s) => [s.id, s])));
  return { rute: await lagreRute(r.id, body), nummer };
}

/** Når en plass deles, skal den nye delen kjøres rett etter den gamle, på alle rutene den gamle står på. */
export async function leggEtterPaRutene(qc: QueryClient, gammelId: string, nyId: string, unntatt?: string) {
  const ruter = await qc.fetchQuery({ ...ruterQuery, staleTime: 0 });
  for (const r of ruter) {
    if (r.id !== unntatt && !r.archived && r.site_ids.includes(gammelId)) leggIListe(qc, "ruter", await lagreRute(r.id, leggEtter(r, gammelId, nyId)));
  }
}

/** Legger stedet på ruta, der det gir minst omvei. */
export function useLeggPaRute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ruteId, stedId }: { ruteId: string; stedId: string }) => leggPa(qc, ruteId, stedId),
    onSuccess: ({ rute, nummer }) => {
      leggIListe(qc, "ruter", rute);
      visMelding(nummer ? `Lagt på ${rute.name} som nummer ${nummer}` : `Står alt på ${rute.name}`);
    },
  });
}

/** Flytter stedet til en annen rute, eller bare tar det ut når `til` er null. */
export function useFlyttSted() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ stedId, fra, til }: { stedId: string; fra: string; til: string | null }) => {
      // Først inn på den nye. Stopper det halvveis, står stedet på begge rutene i stedet for på ingen.
      const ny = til ? await leggPa(qc, til, stedId) : null;
      const gammel = await hentRute(qc, fra);
      return { ny, gammel: await lagreRute(fra, taUt(gammel, stedId)) };
    },
    onSuccess: ({ ny, gammel }) => {
      visMelding(ny ? `Flyttet til ${ny.rute.name}${ny.nummer ? ` som nummer ${ny.nummer}` : ""}` : `Tatt ut av ${gammel.name}`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["ruter"] }),
  });
}

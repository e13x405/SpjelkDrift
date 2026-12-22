import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lagreRute, leggIListe, ruterQuery } from "../../lib/drift";

/** Legger stedet sist på ruta. */
export function useLeggPaRute() {
  const qc = useQueryClient();
  const ruter = useQuery(ruterQuery);
  return useMutation({
    meta: { melding: "Stedet er lagt på ruta" },
    mutationFn: ({ ruteId, stedId }: { ruteId: string; stedId: string }) => {
      const r = ruter.data!.find((x) => x.id === ruteId)!;
      return lagreRute(r.id, { name: r.name, site_ids: [...r.site_ids, stedId], steps: [...r.steps, { kind: "sted", index: r.site_ids.length }] });
    },
    onSuccess: (r) => leggIListe(qc, "ruter", r),
  });
}

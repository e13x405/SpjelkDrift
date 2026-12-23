// Raskeste kjørevei mellom punktene på en rute, hentet fra veinettet (OSRM).
import { useQueries } from "@tanstack/react-query";
import type { Position } from "geojson";
import { snapp } from "../../lib/drift";

/** Én linje per strekk. Null der veinettet ikke svarer. */
export function useKjorevei(par: [Position | null, Position | null][], pa = true) {
  const svar = useQueries({
    queries: par.map(([a, b]) => ({
      queryKey: ["kjorevei", a, b],
      queryFn: () => (a && b ? snapp(a, b) : Promise.resolve(null)),
      enabled: pa && !!a && !!b,
      staleTime: Infinity,
      retry: false,
    })),
  });
  return { linjer: svar.map((q) => (pa ? (q.data ?? null) : null)), venter: pa && svar.some((q) => q.isFetching) };
}

// Hvilke steder på ruta som skal ha jobben sjåføren velger. Rene funksjoner uten native moduler.
import type { Aktivitet, Rute, Sted } from "./sesongdrift";

/** Skal stedet ha denne jobben? Alle steder skal ha alt til serveren sier noe annet. */
export const skalHaJobb = (_sted: Sted, _jobb: Aktivitet): boolean => true;

/** Stedene på ruta som skal ha jobben, i rekkefølgen de kjøres. */
export function stederMedJobb(rute: Rute, steder: Sted[], jobb: Aktivitet): Sted[] {
  const etterId = new Map(steder.map((s) => [s.id, s]));
  return rute.site_ids.flatMap((id) => {
    const s = etterId.get(id);
    return s && skalHaJobb(s, jobb) ? [s] : [];
  });
}

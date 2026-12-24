// Hvilke steder på ruta som skal ha jobben sjåføren velger. Rene funksjoner uten native moduler.
import type { Aktivitet, Rute, Sted } from "./sesongdrift";

/**
 * Skal stedet ha denne jobben? Samme regel som `work_includes` på serveren: bare brøyting og strøing velges per sted,
 * resten gjelder alle. Steder lagret på telefonen før valget fantes, mangler feltet og er alltid med.
 */
export function skalHaJobb(sted: Sted, jobb: Aktivitet): boolean {
  if (jobb !== "broyting" && jobb !== "stroing") return true;
  const arbeid = (sted as Partial<Sted>).effective_work ?? "begge";
  return arbeid === "begge" || arbeid === jobb;
}

/** Stedene på ruta som skal ha jobben, i rekkefølgen de kjøres. */
export function stederMedJobb(rute: Rute, steder: Sted[], jobb: Aktivitet): Sted[] {
  const etterId = new Map(steder.map((s) => [s.id, s]));
  return rute.site_ids.flatMap((id) => {
    const s = etterId.get(id);
    return s && skalHaJobb(s, jobb) ? [s] : [];
  });
}

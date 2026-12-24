// Lederens liste over hvem som har kort eller står på nummeret, til advarselen når noen settes på en rute.
import { manglerTilgang, tilgangKort, tilgangTekst, type Adkomst } from "@spjelkdrift/api";
import { useEffect, useState } from "react";
import { sesongdrift } from "./sesongdrift";

export function useAdkomst(leder = true) {
  const [liste, setListe] = useState<Adkomst[]>([]);
  useEffect(() => {
    // Uten svar kommer det ingen advarsel, men utkallet virker som før.
    if (leder) sesongdrift.adkomst().then((a) => setListe(Object.values(a))).catch(() => {});
  }, [leder]);
  return {
    tekst: (stedIder: string[], id: string | null, navn: string | undefined) => tilgangTekst(navn ?? "Sjåføren", manglerTilgang(liste, stedIder, id)),
    kort: (stedIder: string[], id: string) => tilgangKort(manglerTilgang(liste, stedIder, id)),
  };
}

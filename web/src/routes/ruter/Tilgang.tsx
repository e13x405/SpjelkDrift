// Sier fra når den som skal kjøre ruta, ikke kommer inn overalt. Det er en advarsel: lederen kan velge personen likevel.
import { useQuery } from "@tanstack/react-query";
import { manglerTilgang, tilgangKort, tilgangTekst } from "@spjelkdrift/api";
import { useApper, useRolle } from "../../lib/apper";
import { portkoderQuery } from "../../lib/stedsinfo";
import type { Valg } from "../../Velger";

export function useTilgang() {
  const { leder } = useRolle();
  const { sesong } = useApper();
  const adkomst = useQuery({ ...portkoderQuery, enabled: leder && sesong });
  return {
    tekst: (stedIder: string[], person: { id?: string | null; navn?: string | null }) =>
      tilgangTekst(person.navn ?? "Sjåføren", manglerTilgang(adkomst.data, stedIder, person.id)),
    /** Setter «Mangler tilgang …» på dem det gjelder, så det synes før man velger. */
    merk: <T extends Valg>(valg: T[], stedIder: string[]): T[] =>
      valg.map((v) => {
        const mangler = tilgangKort(manglerTilgang(adkomst.data, stedIder, v.id));
        return mangler ? { ...v, detalj: [mangler, v.detalj].filter(Boolean).join(" · ") } : v;
      }),
  };
}

export function TilgangVarsel({ steder, id, navn, className = "" }: { steder: string[]; id?: string | null; navn?: string | null; className?: string }) {
  const tekst = useTilgang().tekst(steder, { id, navn });
  return tekst ? <p role="status" className={"text-sm text-warn " + className}>{tekst}.</p> : null;
}

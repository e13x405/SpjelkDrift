// Henter veien fra bilen til neste sted, og på nytt når sjåføren kjører en annen vei. Uten dekning eller
// veitjeneste er svaret null, og kartet viser en rett linje.
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiFeil, sesongdrift } from "./sesongdrift";
import { resten, type P } from "./vei";

/** Så langt fra veien er bilen på en annen vei. */
const AVVIK_M = 60;
const VENT_MS = 15_000;
/** Når serveren ikke har veitjenesten, spør vi sjelden. */
const VENT_FEIL_MS = 5 * 60_000;

export function useVei(pos: P | null, maal: (P & { site_id: string }) | null) {
  const [funnet, setFunnet] = useState<{ id: string; vei: P[]; m: number; sek: number | null } | null>(null);
  const neste = useRef({ id: "", t: 0 });
  const id = maal?.site_id ?? "";
  const rest = useMemo(() => {
    if (!pos || !funnet || funnet.id !== id) return null;
    const r = resten(funnet.vei, pos);
    if (r.avvikM > AVVIK_M) return null;
    // Resten av tiden følger resten av veien.
    return { ...r, sek: funnet.sek !== null && funnet.m > 0 ? (funnet.sek * r.m) / funnet.m : null };
  }, [funnet, pos, id]);

  useEffect(() => {
    if (!pos || !maal || rest) return;
    // Et nytt mål hentes med en gang, men ikke når tjenesten mangler.
    const naa = Date.now();
    if (naa < neste.current.t && (neste.current.id === id || neste.current.id === "")) return;
    neste.current = { id, t: naa + VENT_MS };
    sesongdrift
      .vei([pos, maal])
      .then(({ vei, sek }) => {
        if (vei.length < 2) return;
        const hele = [...vei, maal];
        setFunnet({ id, vei: hele, m: resten(hele, hele[0]).m, sek });
      })
      .catch((e) => {
        if (e instanceof ApiFeil) neste.current = { id: "", t: Date.now() + VENT_FEIL_MS };
      });
  }, [pos, id, rest]);

  return rest;
}

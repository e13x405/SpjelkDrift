// Når turen trolig er ferdig: kjøretiden gjennom stedene som gjenstår, og tiden hvert sted pleier å ta.
// Uten veitjenesten, dekning eller en kjent tid på alle stedene vises ikke noe, for da blir det gjetting.
import { useEffect, useMemo, useRef, useState } from "react";
import { sesongdrift, type Sted, type Stopp } from "./sesongdrift";

/** Mest veitjenesten tar imot på én gang. */
const MAKS_PUNKTER = 100;

/** `tilNesteS`: kjøretiden fram til neste sted, 0 når bilen er framme. Regnes bare ut mens `vises` er sann. */
export function useFerdigTid(vises: boolean, gjenstar: Stopp[], steder: Sted[], tilNesteS: number | null): Date | null {
  const nokkel = gjenstar.map((s) => s.site_id).join();
  const [mellom, setMellom] = useState<{ nokkel: string; s: number } | null>(null);
  const spurt = useRef("");

  const minutter = useMemo(() => {
    let sum = 0;
    for (const g of gjenstar) {
      const sted = steder.find((s) => s.id === g.site_id);
      const tar = sted?.plan_minutes ?? sted?.typical_minutes;
      if (tar == null) return null;
      sum += tar;
    }
    return sum;
  }, [nokkel, steder]);

  useEffect(() => {
    if (!vises || minutter === null || gjenstar.length > MAKS_PUNKTER || spurt.current === nokkel) return;
    if (gjenstar.length < 2) return setMellom({ nokkel, s: 0 });
    spurt.current = nokkel;
    sesongdrift
      .vei(gjenstar)
      .then(({ sek }) => sek !== null && setMellom({ nokkel, s: sek }))
      .catch(() => {
        // Prøves på nytt neste gang arket åpnes.
        spurt.current = "";
      });
  }, [vises, nokkel, minutter]);

  if (!vises || gjenstar.length === 0 || minutter === null || tilNesteS === null || mellom?.nokkel !== nokkel) return null;
  // Rundes til nærmeste fem minutter, så det ikke ser mer nøyaktig ut enn det er.
  const fem = 5 * 60_000;
  return new Date(Math.round((Date.now() + minutter * 60_000 + (mellom.s + tilNesteS) * 1000) / fem) * fem);
}

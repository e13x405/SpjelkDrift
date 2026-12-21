// Angre for et skjema: husker tilstanden før hver endring. Endringer som kommer tett (dra et punkt,
// skrive et navn) slås sammen til ett steg.
import { useEffect, useRef, useState } from "react";

const SAMLE_MS = 600;
const MAKS = 50;

/** `verdi` må være memoisert, så den bare får ny identitet når noe faktisk er endret. */
export function useAngre<T>(verdi: T, sett: (v: T) => void) {
  const historikk = useRef<T[]>([]);
  const forrige = useRef(verdi);
  const sist = useRef(0);
  const gjenoppretter = useRef(false);
  const [antall, setAntall] = useState(0);

  useEffect(() => {
    if (forrige.current === verdi) return;
    const na = Date.now();
    if (gjenoppretter.current) {
      gjenoppretter.current = false;
      sist.current = 0; // neste endring er et nytt steg, ikke en del av angringen
    } else {
      if (na - sist.current > SAMLE_MS) {
        historikk.current = [...historikk.current.slice(1 - MAKS), forrige.current];
        setAntall(historikk.current.length);
      }
      sist.current = na;
    }
    forrige.current = verdi;
  }, [verdi]);

  return {
    kanAngre: antall > 0,
    angre() {
      const v = historikk.current.pop();
      if (v === undefined) return;
      gjenoppretter.current = true;
      sist.current = 0;
      setAntall(historikk.current.length);
      sett(v);
    },
    /** Glem historikken, f.eks. etter noe som allerede er lagret på serveren. */
    glem() {
      gjenoppretter.current = true;
      historikk.current = [];
      setAntall(0);
    },
  };
}

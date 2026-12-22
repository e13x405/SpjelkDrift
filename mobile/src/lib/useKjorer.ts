// Er bilen i fart? Brukes til å vise mindre på turskjermen mens man kjører. Slår på fra ca. 16 km/t og av når
// farten har vært under 7 km/t i 6 sekunder, så skjermen ikke hopper fram og tilbake i kryss.
import { useEffect, useRef, useState } from "react";
import type { KartPosisjon } from "./kartposisjon";

const START = 4.5;
const STOPP = 2;
const VENT_MS = 6_000;

export function useKjorer(pos: KartPosisjon | null): boolean {
  const [kjorer, setKjorer] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!pos || (pos.fart ?? 0) < (kjorer ? STOPP : START)) return;
    setKjorer(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setKjorer(false), VENT_MS);
  }, [pos, kjorer]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return kjorer;
}

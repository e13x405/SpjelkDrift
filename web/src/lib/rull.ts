// Når en detaljrute havner under lista (telefon, smal skjerm), blar vi ned til den.
import { useEffect, useRef } from "react";

export function useRullTilValgt<T extends HTMLElement>(valgt: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!valgt || !el) return;
    const topp = el.getBoundingClientRect().top;
    if (topp > window.innerHeight * 0.6) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [valgt]);
  return ref;
}

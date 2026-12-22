// Små beskjeder nederst på skjermen («Lagret», «Sendt», «Ferdig med stedet · Angre»). De forsvinner av seg
// selv og kan ha ett valg, f.eks. «Angre». Brukes fra alle skjermer uten at hver skjerm må vise noe selv.
import { useEffect, useState } from "react";

export type Melding = { id: number; tekst: string; undertekst?: string; tone: "ok" | "venter"; plass?: "topp" | "bunn"; valg?: { tekst: string; gjor: () => void }; varighetMs?: number };

let neste = 1;
let na: Melding | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const lyttere = new Set<(m: Melding | null) => void>();

function sett(m: Melding | null) {
  na = m;
  lyttere.forEach((l) => l(m));
}

/** Viser en beskjed. Står i 4 sekunder, eller 7 når den har et valg. */
export function meld(m: Omit<Melding, "id" | "tone"> & { tone?: Melding["tone"] }) {
  if (timer) clearTimeout(timer);
  sett({ tone: "ok", ...m, id: neste++ });
  timer = setTimeout(() => sett(null), m.varighetMs ?? (m.valg ? 7_000 : 4_000));
}

export function lukkMelding() {
  if (timer) clearTimeout(timer);
  sett(null);
}

/** Beskjeden etter at noe er lagret: ærlig om det er sendt eller venter på dekning. */
export function meldLagret(hva: string, tilkoblet: boolean, valg?: Melding["valg"]) {
  meld(
    tilkoblet
      ? { tekst: hva, undertekst: "Sendes nå", valg }
      : { tekst: hva, undertekst: "Lagret på telefonen, sendes når du har dekning", tone: "venter", valg },
  );
}

export function useMelding() {
  const [m, setM] = useState<Melding | null>(na);
  useEffect(() => {
    lyttere.add(setM);
    return () => void lyttere.delete(setM);
  }, []);
  return m;
}
